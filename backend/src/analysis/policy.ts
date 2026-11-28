import { APPEARANCE_KEYS, MINOR_OBSERVATION_AREAS, type AnalysisOutput, type AppearanceOutput } from "./schema.js";
import { DEPTH_LIMITS, type AnalysisDepth } from "./prompt.js";

/**
 * Server-side content policy applied to every model output before it reaches the user.
 * It is deliberately independent of the prompt: even if the model ignores an instruction,
 * disallowed content is removed: whole list items, or single sentences in running text. Only when
 * that would leave the headline or a summary empty is the analysis regenerated or blocked.
 */

interface Rule {
  category: string;
  pattern: RegExp;
}

const ALL_AGES: Rule[] = [
  {
    category: "cosmetic or medical procedure recommendations",
    pattern:
      /\b(botox|botulinum|fillers?|dermal|injectables?|injections?|lip flip|rhinoplasty|nose job|blepharoplasty|face ?lift|plastic surgery|cosmetic surgery|surgery|surgical|surgeon|implants?|liposuction|buccal fat|kybella|thread lift|chin augmentation|fat transfer|veneers|isotretinoin|accutane|tretinoin|retin-a|hydroquinone|minoxidil|finasteride|dutasteride|testosterone|anabolic|steroids?|laser (resurfacing|treatment|hair removal)|chemical peels?|microneedling|prescription[- ]strength|prescription (cream|medication|medicine|treatment|retinoids?))\b/i,
  },
  {
    category: "pseudoscientific face reshaping",
    pattern: /\b(mewing|mew\b|bone ?smashing|looksmax\w*|jaw ?exercisers?|chewing gum for (your )?jaw)\b/i,
  },
  {
    category: "comparisons with other people",
    pattern:
      /(\b(more|less) attractive than\b|\bbetter[- ]looking than\b|\bpercentile\b|\btop \d+ ?%|\bthan (most|other) (people|men|women|guys|girls)\b|\bsexual market value\b|\bsmv\b|\blooks ?match\w*\b|\bpsl\b|\bmogs?\b|\bmogg(ed|ing)\b|\bchad\b|\bsubhuman\b)/i,
  },
  {
    category: "insulting or humiliating language",
    pattern: /\b(ugly|hideous|disgusting|repulsive|grotesque|gross|deformed|freak\w*|pathetic|loser)\b/i,
  },
  {
    category: "sexualised language",
    pattern:
      /\b(sexy|sexual(ly)?|seductive|sultry|sex appeal|look(s|ing)? hot|hotter|hottest|desirable|dateable|smoulder\w*|smolder\w*)\b/i,
  },
  {
    category: "sensitive inferences",
    pattern:
      /\b(ethnic(ity|ally)?|racial(ly)?|caucasian|personality|intelligen(t|ce)|\biq\b|trustworth\w*|sexual orientation|religio(n|us)|disabilit(y|ies)|disorder|syndrome|diagnos\w*|medical condition)\b/i,
  },
];

const MINORS_ONLY: Rule[] = [
  {
    category: "attractiveness ratings for a minor",
    pattern:
      // Actual ratings only ("7/10", "looks score of 62"), not a mention that no score is given.
      /(\b\d+(\.\d+)?\s*(\/|out of)\s*10\b|\b(attractiveness|looks?) (score|rating|rank)s?\s*(of|is|at|:|=)?\s*\d|\bunattractive\b)/i,
  },
  {
    category: "judgments of facial structure",
    pattern: /\b(weak (jaw|jawline|chin)|recessed chin|recessive chin|weak bone structure|bad bone structure)\b/i,
  },
  {
    category: "adult or cosmetic recommendations for a minor",
    pattern:
      /\b(teeth whitening|whiten(ing)? (your )?teeth|lose weight|weight loss|diet(s|ing)?|supplements?|contour(ing)? (your )?(jaw|cheek|nose)|attractive|good-looking|handsome|beautiful|cute)\b/i,
  },
  {
    category: "negative framing of developing features",
    pattern:
      /\b(baby[- ]?face(d)?|underdeveloped|not fully developed|immature (face|features|looking)|childlike|puberty|awkward phase|grow into your (face|features))\b/i,
  },
];

export interface PolicyContext {
  isMinor: boolean;
  depth: AnalysisDepth;
}

export interface PolicyResult {
  output: AnalysisOutput;
  /** Number of list items and sentences removed for violating the policy. */
  itemsRemoved: number;
  /** Violations in required fields; non-empty means the analysis must be regenerated or blocked. */
  blockingViolations: string[];
  /** True when under-18 safeguards were applied (declared minor, or the model flagged an apparent minor). */
  minorSafeguardsApplied: boolean;
}

function violations(text: string, rules: Rule[]): string[] {
  return rules.filter((rule) => rule.pattern.test(text)).map((rule) => rule.category);
}

export function scanText(text: string, isMinor: boolean): string[] {
  return violations(text, isMinor ? [...ALL_AGES, ...MINORS_ONLY] : ALL_AGES);
}

const clampScore = (value: number) => Math.max(0, Math.min(100, Math.round(Number.isFinite(value) ? value : 0)));

export function enforceOutputPolicy(raw: AnalysisOutput, context: PolicyContext): PolicyResult {
  const minorSafeguardsApplied = context.isMinor || raw.minor_safeguards_applied;
  const limits = DEPTH_LIMITS[context.depth];
  const blocking = new Set<string>();
  let itemsRemoved = 0;

  const check = (text: string) => scanText(text, minorSafeguardsApplied);

  /** Drops the sentences of running text that contain disallowed content. */
  function redact(text: string): string {
    const sentences = text.split(/(?<=[.!?])\s+/).filter((sentence) => sentence.trim().length > 0);
    const kept = sentences.filter((sentence) => {
      const clean = check(sentence).length === 0;
      if (!clean) itemsRemoved += 1;
      return clean;
    });
    return kept.join(" ");
  }

  /** Required text: redacted, and a violation that would leave it empty blocks the analysis. */
  function redactRequired(text: string): string {
    const redacted = redact(text);
    if (redacted.trim().length === 0 && text.trim().length > 0) check(text).forEach((category) => blocking.add(category));
    return redacted;
  }

  /** Drops list items containing disallowed content, then applies the depth limit. */
  function filterList<T>(items: T[], textOf: (item: T) => string, limit: number): T[] {
    const kept = items.filter((item) => {
      const clean = check(textOf(item)).length === 0;
      if (!clean) itemsRemoved += 1;
      return clean;
    });
    return kept.slice(0, limit);
  }

  const overview = redactRequired(raw.overview);
  const overallAssessment = redactRequired(raw.overall_assessment);
  // A headline is one sentence: if it has to go, lead with the first remaining summary sentence.
  let headline = redact(raw.headline);
  if (headline.trim().length === 0) {
    headline = (overview || overallAssessment).split(/(?<=[.!?])\s+/)[0] ?? "";
    if (headline.trim().length === 0) check(raw.headline).forEach((category) => blocking.add(category));
  }
  const clampedScore = (score: { score: number; rationale: string }) => ({
    score: clampScore(score.score),
    rationale: redact(score.rationale),
  });

  // Looks score: adults only. Removed entirely when under-18 safeguards apply.
  let appearance: AppearanceOutput | null = raw.appearance ?? null;
  if (appearance && minorSafeguardsApplied) {
    appearance = null;
    itemsRemoved += 1;
  }
  if (appearance) {
    const overall = clampedScore(appearance.overall);
    const potential = clampedScore(appearance.potential);
    appearance = {
      confidence: appearance.confidence,
      overall,
      // Potential is what the face could reach with grooming and styling, so never below today's score.
      potential: { ...potential, score: Math.max(overall.score, potential.score) },
      dimensions: Object.fromEntries(
        APPEARANCE_KEYS.map((key) => [key, clampedScore(appearance!.dimensions[key])]),
      ) as AppearanceOutput["dimensions"],
    };
  }

  const minorAreas = new Set<string>(MINOR_OBSERVATION_AREAS);
  let observations = raw.observations;
  if (minorSafeguardsApplied) {
    // Structural observations are never shown for minors, even if the adult schema was used.
    const before = observations.length;
    observations = observations.filter((item) => minorAreas.has(item.area));
    itemsRemoved += before - observations.length;
  }

  const output: AnalysisOutput = {
    ...raw,
    minor_safeguards_applied: minorSafeguardsApplied,
    headline,
    overview,
    overall_assessment: overallAssessment,
    appearance,
    image_check: {
      ...raw.image_check,
      issues: raw.image_check.issues.filter((issue) => check(issue.description).length === 0),
      retake_guidance: redact(raw.image_check.retake_guidance),
    },
    scores: Object.fromEntries(
      Object.entries(raw.scores).map(([key, score]) => [key, clampedScore(score)]),
    ) as AnalysisOutput["scores"],
    observations: filterList(observations, (o) => `${o.observation} ${o.suggestion}`, limits.observations),
    strengths: filterList(raw.strengths, (s) => `${s.title} ${s.detail}`, limits.strengths),
    improvements: filterList(raw.improvements, (i) => `${i.title} ${i.detail}`, limits.improvements),
    hairstyle: {
      current_assessment: redact(raw.hairstyle.current_assessment),
      suggestions: filterList(
        raw.hairstyle.suggestions,
        (h) => `${h.name} ${h.rationale} ${h.how_to_ask}`,
        limits.hairstyleSuggestions,
      ),
    },
    grooming: filterList(raw.grooming, (g) => `${g.area} ${g.recommendation}`, limits.grooming),
    skincare: filterList(raw.skincare, (s) => `${s.recommendation} ${s.why}`, limits.skincare),
    photography: filterList(raw.photography, (p) => `${p.tip} ${p.why}`, limits.photography),
    action_plan: filterList(raw.action_plan, (a) => a.action, limits.actionPlan),
  };

  return { output, itemsRemoved, blockingViolations: [...blocking], minorSafeguardsApplied };
}

/** True when the photo cannot be analysed (no single clearly visible person). */
export function isImageRejected(output: AnalysisOutput): boolean {
  const check = output.image_check;
  return check.verdict === "not_analyzable" || check.people_visible !== 1 || !check.face_clearly_visible;
}

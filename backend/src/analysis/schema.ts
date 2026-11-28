import { z } from "zod";

/**
 * Structured output schema Claude must follow. Field names are snake_case to match the
 * prompt; the server maps them to the camelCase API contract in `present.ts`.
 *
 * Structured outputs do not support numeric bounds, so scores are clamped server-side.
 * Two variants exist. Only the adult schema has looks keys in `scores`. The under-18 schema can
 * express neither a looks score nor observations about facial structure, so those restrictions
 * do not depend on the model following instructions.
 */

export const IMAGE_ISSUE_TYPES = [
  "low_light",
  "harsh_light",
  "backlit",
  "blur",
  "low_resolution",
  "heavy_filter",
  "sunglasses",
  "obstruction",
  "extreme_angle",
  "face_too_small",
  "face_cropped",
  "multiple_people",
  "no_face",
  "strong_expression",
  "other",
] as const;

export const ADULT_OBSERVATION_AREAS = [
  "symmetry",
  "facial_presentation",
  "expression",
  "eyes_and_gaze",
  "eyebrows",
  "skin_presentation",
  "facial_hair",
  "hair_and_hairline",
  "angle_and_posture",
] as const;

export const MINOR_OBSERVATION_AREAS = [
  "expression",
  "eyes_and_gaze",
  "eyebrows",
  "skin_presentation",
  "facial_hair",
  "hair_and_hairline",
  "angle_and_posture",
] as const;

export const IMPROVEMENT_CATEGORIES = ["grooming", "hair", "skin", "photography", "expression", "styling"] as const;
export const ACTION_TIMEFRAMES = ["today", "this_week", "this_month"] as const;
export const PRIORITIES = ["high", "medium", "low"] as const;
export const SCORE_KEYS = ["lighting", "image_clarity", "composition", "grooming"] as const;
export type ScoreKey = (typeof SCORE_KEYS)[number];
/** Adult looks breakdown. Grooming is part of it: adults get no photo-quality scores. */
export const APPEARANCE_KEYS = ["facial_harmony", "symmetry", "skin", "facial_definition", "eye_area", "grooming"] as const;
export type AppearanceKey = (typeof APPEARANCE_KEYS)[number];

const ImageIssue = z.object({
  type: z.enum(IMAGE_ISSUE_TYPES),
  severity: z.enum(["minor", "major", "blocking"]),
  description: z.string(),
});

const ImageCheck = z.object({
  people_visible: z.number().int(),
  face_clearly_visible: z.boolean(),
  verdict: z.enum(["analyzable", "analyzable_with_caveats", "not_analyzable"]),
  issues: z.array(ImageIssue),
  retake_guidance: z.string(),
});

/** Keys of the entries in `scores` for adults: looks only, no photo-quality scores. */
export const LOOKS_SCORE_KEYS = ["looks", "potential", ...APPEARANCE_KEYS] as const;
export const FINDING_KINDS = ["strength", "improvement"] as const;
export const TIP_KINDS = ["grooming", "skincare", "photography"] as const;

/**
 * What Claude returns. Deliberately compact: Anthropic compiles the schema into a grammar with a
 * size limit, and the first looks-score schema (named objects per score, separate lists per tip
 * type) was rejected with "The compiled grammar is too large". All scores therefore share one
 * keyed list, and findings and tips are single lists with a `kind`. `toAnalysisOutput` turns this
 * into the richer internal shape. Verify any schema change against the real API before shipping.
 */
function buildModelSchema<Areas extends readonly [string, ...string[]], Keys extends readonly [string, ...string[]]>(
  areas: Areas,
  scoreKeys: Keys,
) {
  return z.object({
    image_check: ImageCheck,
    minor_safeguards_applied: z.boolean(),
    headline: z.string(),
    overview: z.string(),
    overall_assessment: z.string(),
    scores: z.array(z.object({ key: z.enum(scoreKeys), score: z.number().int(), rationale: z.string() })),
    observations: z.array(z.object({ area: z.enum(areas), observation: z.string(), suggestion: z.string() })),
    findings: z.array(
      z.object({ kind: z.enum(FINDING_KINDS), title: z.string(), detail: z.string(), priority: z.enum(PRIORITIES) }),
    ),
    hairstyle: z.object({
      current_assessment: z.string(),
      suggestions: z.array(
        z.object({ name: z.string(), rationale: z.string(), how_to_ask: z.string(), maintenance: z.enum(["low", "medium", "high"]) }),
      ),
    }),
    tips: z.array(z.object({ kind: z.enum(TIP_KINDS), title: z.string(), detail: z.string() })),
    action_plan: z.array(z.object({ timeframe: z.enum(ACTION_TIMEFRAMES), action: z.string() })),
  });
}

export const AdultAnalysisSchema = buildModelSchema(ADULT_OBSERVATION_AREAS, LOOKS_SCORE_KEYS).extend({
  looks_confidence: z.enum(["high", "medium", "low"]),
});
/** Under-18: photo and grooming scores only, never a looks score. */
export const MinorAnalysisSchema = buildModelSchema(MINOR_OBSERVATION_AREAS, SCORE_KEYS);
/** Either schema's parsed output (the minor one is a structural subset of this). */
export type ModelOutput = Omit<z.infer<typeof AdultAnalysisSchema>, "scores" | "looks_confidence"> & {
  scores: { key: string; score: number; rationale: string }[];
  looks_confidence?: "high" | "medium" | "low";
};

// ---------------------------------------------------------------------------------------------
// Internal shape used by the policy and the API presenter.

export interface ScoreValue {
  score: number;
  rationale: string;
}

export interface AppearanceOutput {
  overall: ScoreValue;
  potential: ScoreValue;
  confidence: "high" | "medium" | "low";
  dimensions: Record<AppearanceKey, ScoreValue>;
}

export type ImageIssueType = (typeof IMAGE_ISSUE_TYPES)[number];

export interface AnalysisOutput {
  image_check: {
    people_visible: number;
    face_clearly_visible: boolean;
    verdict: "analyzable" | "analyzable_with_caveats" | "not_analyzable";
    issues: { type: ImageIssueType; severity: "minor" | "major" | "blocking"; description: string }[];
    retake_guidance: string;
  };
  minor_safeguards_applied: boolean;
  headline: string;
  overview: string;
  overall_assessment: string;
  /** Photo and grooming scores: all four for under-18 analyses; for adults only a grooming fallback when there is no looks score. */
  scores: Partial<Record<ScoreKey, ScoreValue>>;
  /** Adults only; absent or null for under-18 analyses. */
  appearance?: AppearanceOutput | null;
  observations: { area: (typeof ADULT_OBSERVATION_AREAS)[number]; observation: string; suggestion: string }[];
  strengths: { title: string; detail: string }[];
  improvements: { title: string; detail: string; priority: (typeof PRIORITIES)[number]; category: string }[];
  hairstyle: {
    current_assessment: string;
    suggestions: { name: string; rationale: string; how_to_ask: string; maintenance: "low" | "medium" | "high" }[];
  };
  grooming: { area: string; recommendation: string }[];
  skincare: { recommendation: string; why: string }[];
  photography: { tip: string; why: string }[];
  action_plan: { timeframe: (typeof ACTION_TIMEFRAMES)[number]; action: string }[];
}

export class MissingScoreError extends Error {}

/**
 * Converts Claude's compact answer into the internal shape. Under 18, the four photo and grooming
 * scores must be present (first entry wins); for a photo that can't be analysed, missing scores
 * default to 0. Adults get the looks breakdown, or grooming alone if there is no looks score.
 */
export function toAnalysisOutput(raw: ModelOutput, withLooks: boolean): AnalysisOutput {
  const byKey = new Map<string, ScoreValue>();
  for (const entry of raw.scores) {
    if (!byKey.has(entry.key)) byKey.set(entry.key, { score: entry.score, rationale: entry.rationale });
  }
  const unusable = raw.image_check.verdict === "not_analyzable";
  const need = (key: string): ScoreValue => {
    const value = byKey.get(key);
    if (value) return value;
    if (unusable) return { score: 0, rationale: "" };
    throw new MissingScoreError(`Claude's answer is missing the "${key}" score.`);
  };
  const looksConfidence = raw.looks_confidence;
  // An apparent minor gets no looks score; the policy drops it too, so don't demand the entries.
  // If Claude leaves out any looks entry, show the result without a looks score rather than
  // failing the whole analysis.
  const looksComplete = LOOKS_SCORE_KEYS.every((key) => byKey.has(key));
  const appearance: AppearanceOutput | null =
    withLooks && !raw.minor_safeguards_applied && (looksComplete || unusable)
      ? {
          overall: need("looks"),
          potential: need("potential"),
          confidence: looksConfidence ?? "low",
          dimensions: Object.fromEntries(APPEARANCE_KEYS.map((key) => [key, need(key)])) as Record<AppearanceKey, ScoreValue>,
        }
      : null;
  const grooming = byKey.get("grooming");
  const scores: Partial<Record<ScoreKey, ScoreValue>> = !withLooks
    ? (Object.fromEntries(SCORE_KEYS.map((key) => [key, need(key)])) as Record<ScoreKey, ScoreValue>)
    : !appearance && grooming
      ? { grooming }
      : {};
  const tipsOf = (kind: (typeof TIP_KINDS)[number]) => raw.tips.filter((tip) => tip.kind === kind);
  return {
    image_check: raw.image_check,
    minor_safeguards_applied: raw.minor_safeguards_applied,
    headline: raw.headline,
    overview: raw.overview,
    overall_assessment: raw.overall_assessment,
    scores,
    appearance,
    observations: raw.observations,
    strengths: raw.findings.filter((f) => f.kind === "strength").map(({ title, detail }) => ({ title, detail })),
    improvements: raw.findings
      .filter((f) => f.kind === "improvement")
      .map(({ title, detail, priority }) => ({ title, detail, priority, category: "general" })),
    hairstyle: raw.hairstyle,
    grooming: tipsOf("grooming").map((tip) => ({ area: tip.title, recommendation: tip.detail })),
    skincare: tipsOf("skincare").map((tip) => ({ recommendation: tip.title, why: tip.detail })),
    photography: tipsOf("photography").map((tip) => ({ tip: tip.title, why: tip.detail })),
    action_plan: raw.action_plan,
  };
}

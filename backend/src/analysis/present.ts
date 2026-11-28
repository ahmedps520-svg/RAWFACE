import type { AgePolicy } from "./age.js";
import type { AnalysisDepth } from "./prompt.js";
import { APPEARANCE_KEYS, SCORE_KEYS, type AnalysisOutput, type AppearanceKey, type ScoreKey } from "./schema.js";

const SCORE_LABELS: Record<ScoreKey, string> = {
  lighting: "Lighting",
  image_clarity: "Image clarity",
  composition: "Composition",
  grooming: "Grooming presentation",
};

const SCORE_DESCRIPTIONS: Record<ScoreKey, string> = {
  lighting: "How evenly and flatteringly the face is lit.",
  image_clarity: "Focus, sharpness, resolution and noise.",
  composition: "Framing, camera angle, lens distance and background.",
  grooming: "Visible upkeep of hair, facial hair, eyebrows and skin presentation.",
};

const OBSERVATION_LABELS: Record<string, string> = {
  symmetry: "Symmetry (visual observation)",
  facial_presentation: "Facial presentation",
  expression: "Expression",
  eyes_and_gaze: "Eyes and gaze",
  eyebrows: "Eyebrows",
  skin_presentation: "Skin presentation",
  facial_hair: "Facial hair",
  hair_and_hairline: "Hair and hairline",
  angle_and_posture: "Angle and posture",
};

const APPEARANCE_LABELS: Record<AppearanceKey, { label: string; description: string }> = {
  facial_harmony: { label: "Facial harmony", description: "How the proportions and features balance together." },
  symmetry: { label: "Symmetry", description: "Left-right balance of the face as it appears here." },
  skin: { label: "Skin", description: "Visible clarity, texture and evenness." },
  facial_definition: { label: "Definition", description: "Jawline, cheekbones and overall structure." },
  eye_area: { label: "Eye area", description: "Eyes, brows and the area around them." },
  grooming: { label: "Grooming", description: "Upkeep of hair, facial hair, brows and visible skin." },
};

export const ANALYSIS_DISCLAIMER =
  "This is an AI opinion based on a single photo. Scores describe photo quality and visible presentation, not attractiveness, and are not objective measurements of you or your worth.";

export const LOOKS_DISCLAIMER =
  "Your looks score is an AI's subjective opinion of one photo, not an objective measurement and not a judgement of your worth.";

/** Public API shape returned to the iOS app. Never includes the user's exact age. */
export interface AnalysisResponse {
  id: string;
  createdAt: string;
  promptVersion: string;
  model: string;
  ageGroup: AgePolicy["group"];
  ageGroupLabel: string;
  depth: AnalysisDepth;
  /** Under 18: average of the photo and grooming scores. Adults: the looks score. */
  presentationIndex: number;
  /** The number shown largest: the looks score for adults, the presentation score for teens. */
  mainScore: { kind: "looks" | "presentation"; label: string; score: number; caption: string };
  /** Adults only (null for under-18 analyses). */
  appearance: {
    overall: { score: number; rationale: string };
    potential: { score: number; rationale: string };
    confidence: "high" | "medium" | "low";
    dimensions: { key: AppearanceKey; label: string; description: string; score: number; rationale: string }[];
  } | null;
  /** Photo and grooming scores. Empty for adults with a looks score: everything they see is about looks. */
  scores: { key: ScoreKey; label: string; description: string; score: number; rationale: string }[];
  headline: string;
  overview: string;
  overallAssessment: string;
  imageCheck: {
    verdict: AnalysisOutput["image_check"]["verdict"];
    issues: { type: string; severity: string; description: string }[];
    retakeGuidance: string;
  };
  observations: { area: string; label: string; observation: string; suggestion: string }[];
  strengths: { title: string; detail: string }[];
  improvements: { title: string; detail: string; priority: string; category: string }[];
  hairstyle: {
    currentAssessment: string;
    suggestions: { name: string; rationale: string; howToAsk: string; maintenance: string }[];
  };
  grooming: { area: string; recommendation: string }[];
  skincare: { recommendation: string; why: string }[];
  photography: { tip: string; why: string }[];
  actionPlan: { timeframe: string; action: string }[];
  safeguards: { minorSafeguardsApplied: boolean; itemsRemoved: number };
  disclaimer: string;
}

const presentKeys = (output: AnalysisOutput) => SCORE_KEYS.filter((key) => output.scores[key] !== undefined);

/**
 * Under 18, the presentation index is a deterministic average of the photo and grooming scores;
 * it is not an attractiveness rating. Adults have no photo scores, so it is their looks score.
 */
export function presentationIndex(output: AnalysisOutput): number {
  if (output.appearance) return output.appearance.overall.score;
  const values = presentKeys(output).map((key) => output.scores[key]!.score);
  if (values.length === 0) return 0;
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
}

function presentationCaption(keys: ScoreKey[]): string {
  if (keys.length === SCORE_KEYS.length) return "Average of lighting, clarity, composition and grooming.";
  return `Based on ${keys.map((key) => SCORE_LABELS[key].toLowerCase()).join(" and ") || "this photo"}.`;
}

export function presentAnalysis(args: {
  id: string;
  createdAt: Date;
  promptVersion: string;
  model: string;
  policy: AgePolicy;
  depth: AnalysisDepth;
  output: AnalysisOutput;
  itemsRemoved: number;
}): AnalysisResponse {
  const { output } = args;
  const index = presentationIndex(output);
  const appearance = output.appearance ?? null;
  return {
    id: args.id,
    createdAt: args.createdAt.toISOString(),
    promptVersion: args.promptVersion,
    model: args.model,
    ageGroup: args.policy.group,
    ageGroupLabel: args.policy.label,
    depth: args.depth,
    presentationIndex: index,
    mainScore: appearance
      ? {
          kind: "looks",
          label: "Looks score",
          score: appearance.overall.score,
          caption: "AI opinion of your facial attractiveness.",
        }
      : {
          kind: "presentation",
          label: "Presentation score",
          score: index,
          caption: presentationCaption(presentKeys(output)),
        },
    appearance: appearance
      ? {
          overall: { ...appearance.overall },
          potential: { ...appearance.potential },
          confidence: appearance.confidence,
          dimensions: APPEARANCE_KEYS.map((key) => ({
            key,
            ...APPEARANCE_LABELS[key],
            score: appearance.dimensions[key].score,
            rationale: appearance.dimensions[key].rationale,
          })),
        }
      : null,
    scores: appearance
      ? []
      : presentKeys(output).map((key) => ({
          key,
          label: SCORE_LABELS[key],
          description: SCORE_DESCRIPTIONS[key],
          score: output.scores[key]!.score,
          rationale: output.scores[key]!.rationale,
        })),
    headline: output.headline,
    overview: output.overview,
    overallAssessment: output.overall_assessment,
    imageCheck: {
      verdict: output.image_check.verdict,
      issues: output.image_check.issues.map((issue) => ({ ...issue })),
      retakeGuidance: output.image_check.retake_guidance,
    },
    observations: output.observations.map((item) => ({
      area: item.area,
      label: OBSERVATION_LABELS[item.area] ?? item.area,
      observation: item.observation,
      suggestion: item.suggestion,
    })),
    strengths: output.strengths,
    improvements: output.improvements,
    hairstyle: {
      currentAssessment: output.hairstyle.current_assessment,
      suggestions: output.hairstyle.suggestions.map((item) => ({
        name: item.name,
        rationale: item.rationale,
        howToAsk: item.how_to_ask,
        maintenance: item.maintenance,
      })),
    },
    grooming: output.grooming,
    skincare: output.skincare,
    photography: output.photography,
    actionPlan: output.action_plan,
    safeguards: { minorSafeguardsApplied: output.minor_safeguards_applied, itemsRemoved: args.itemsRemoved },
    disclaimer: appearance ? LOOKS_DISCLAIMER : ANALYSIS_DISCLAIMER,
  };
}

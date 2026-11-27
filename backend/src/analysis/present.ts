import type { AgePolicy } from "./age.js";
import type { AnalysisDepth } from "./prompt.js";
import { SCORE_KEYS, type AnalysisOutput, type ScoreKey } from "./schema.js";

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

export const ANALYSIS_DISCLAIMER =
  "This is an AI opinion based on a single photo. Scores describe photo quality and visible presentation, not attractiveness, and are not objective measurements of you or your worth.";

/** Public API shape returned to the iOS app. Never includes the user's exact age. */
export interface AnalysisResponse {
  id: string;
  createdAt: string;
  promptVersion: string;
  model: string;
  ageGroup: AgePolicy["group"];
  ageGroupLabel: string;
  depth: AnalysisDepth;
  presentationIndex: number;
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

/**
 * The presentation index is a deterministic average of the four presentation scores.
 * It summarises photo and grooming quality; it is not an attractiveness rating.
 */
export function presentationIndex(output: AnalysisOutput): number {
  const values = SCORE_KEYS.map((key) => output.scores[key].score);
  return Math.round(values.reduce((sum, value) => sum + value, 0) / values.length);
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
  return {
    id: args.id,
    createdAt: args.createdAt.toISOString(),
    promptVersion: args.promptVersion,
    model: args.model,
    ageGroup: args.policy.group,
    ageGroupLabel: args.policy.label,
    depth: args.depth,
    presentationIndex: presentationIndex(output),
    scores: SCORE_KEYS.map((key) => ({
      key,
      label: SCORE_LABELS[key],
      description: SCORE_DESCRIPTIONS[key],
      score: output.scores[key].score,
      rationale: output.scores[key].rationale,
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
    disclaimer: ANALYSIS_DISCLAIMER,
  };
}

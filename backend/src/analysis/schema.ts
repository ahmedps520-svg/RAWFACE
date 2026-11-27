import { z } from "zod";

/**
 * Structured output schema Claude must follow. Field names are snake_case to match the
 * prompt; the server maps them to the camelCase API contract in `present.ts`.
 *
 * Structured outputs do not support numeric bounds, so scores are clamped server-side.
 * Two variants exist. Only the adult schema has `appearance` (the looks score). The under-18
 * schema can express neither a looks score nor observations about facial structure, so those
 * restrictions do not depend on the model following instructions.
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
export const APPEARANCE_KEYS = ["facial_harmony", "symmetry", "skin", "facial_definition", "eye_area"] as const;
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

const Score = z.object({
  score: z.number().int(),
  rationale: z.string(),
});

const Strength = z.object({ title: z.string(), detail: z.string() });

const Improvement = z.object({
  title: z.string(),
  detail: z.string(),
  priority: z.enum(PRIORITIES),
  category: z.enum(IMPROVEMENT_CATEGORIES),
});

const HairstyleSuggestion = z.object({
  name: z.string(),
  rationale: z.string(),
  how_to_ask: z.string(),
  maintenance: z.enum(["low", "medium", "high"]),
});

const Appearance = z.object({
  overall: Score,
  potential: Score,
  confidence: z.enum(["high", "medium", "low"]),
  dimensions: z.object({
    facial_harmony: Score,
    symmetry: Score,
    skin: Score,
    facial_definition: Score,
    eye_area: Score,
  }),
});

function buildSchema<Areas extends readonly [string, ...string[]]>(areas: Areas) {
  return z.object({
    image_check: ImageCheck,
    minor_safeguards_applied: z.boolean(),
    headline: z.string(),
    overview: z.string(),
    overall_assessment: z.string(),
    scores: z.object({
      lighting: Score,
      image_clarity: Score,
      composition: Score,
      grooming: Score,
    }),
    observations: z.array(
      z.object({
        area: z.enum(areas),
        observation: z.string(),
        suggestion: z.string(),
      }),
    ),
    strengths: z.array(Strength),
    improvements: z.array(Improvement),
    hairstyle: z.object({
      current_assessment: z.string(),
      suggestions: z.array(HairstyleSuggestion),
    }),
    grooming: z.array(z.object({ area: z.string(), recommendation: z.string() })),
    skincare: z.array(z.object({ recommendation: z.string(), why: z.string() })),
    photography: z.array(z.object({ tip: z.string(), why: z.string() })),
    action_plan: z.array(z.object({ timeframe: z.enum(ACTION_TIMEFRAMES), action: z.string() })),
  });
}

export const AdultAnalysisSchema = buildSchema(ADULT_OBSERVATION_AREAS).extend({ appearance: Appearance });
export const MinorAnalysisSchema = buildSchema(MINOR_OBSERVATION_AREAS);

export type AppearanceOutput = z.infer<typeof Appearance>;
/** Common shape of both variants: the minor variant has no appearance and a subset of areas. */
export type AnalysisOutput = Omit<z.infer<typeof AdultAnalysisSchema>, "appearance"> & {
  appearance?: AppearanceOutput | null;
};
export type ImageIssueType = (typeof IMAGE_ISSUE_TYPES)[number];

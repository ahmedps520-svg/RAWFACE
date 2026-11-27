import { HttpError } from "../lib/errors.js";

export type AgeGroup = "teen" | "young_adult" | "adult";

export interface AgePolicy {
  /** Declared age. Sent to Claude only so it can tailor recommendations; never stored or returned. */
  age: number;
  group: AgeGroup;
  label: string;
  isMinor: boolean;
}

export const AGE_GROUP_LABELS: Record<AgeGroup, string> = {
  teen: "Teen analysis",
  young_adult: "Young adult analysis",
  adult: "Adult analysis",
};

export const MAX_USER_AGE = 120;

export function ageGroupFor(age: number): AgeGroup {
  if (age < 18) return "teen";
  if (age < 25) return "young_adult";
  return "adult";
}

/**
 * Validates a declared age and resolves the analysis restrictions that apply to it.
 * This runs on the server for every request, independently of anything the prompt says,
 * so a modified client cannot opt a minor out of the under-18 safeguards.
 */
export function resolveAgePolicy(rawAge: unknown, minimumAge: number): AgePolicy {
  if (typeof rawAge !== "number" || !Number.isInteger(rawAge)) {
    throw new HttpError(422, "invalid_age", "Age must be a whole number.");
  }
  if (rawAge < minimumAge) {
    throw new HttpError(
      403,
      "age_not_supported",
      `RAWFACE is available to people aged ${minimumAge} and over.`,
    );
  }
  if (rawAge > MAX_USER_AGE) {
    throw new HttpError(422, "invalid_age", "Please enter a valid age.");
  }
  const group = ageGroupFor(rawAge);
  return { age: rawAge, group, label: AGE_GROUP_LABELS[group], isMinor: rawAge < 18 };
}

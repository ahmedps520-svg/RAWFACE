/**
 * Writes JSON fixtures of the public API contract, produced by the real presenter and policy
 * code, into the iOS test bundle so the Swift models are tested against what the server sends.
 *   npx tsx scripts/export-contract-fixtures.ts
 */
import { writeFileSync } from "node:fs";
import { resolveAgePolicy } from "../src/analysis/age.js";
import { enforceOutputPolicy } from "../src/analysis/policy.js";
import { presentAnalysis } from "../src/analysis/present.js";
import { PROMPT_VERSION } from "../src/analysis/prompt.js";
import { sampleOutput } from "../test/helpers.js";

const target = new URL("../../ios/RAWFACETests/Fixtures/", import.meta.url);

function build(age: number, id: string) {
  const policy = resolveAgePolicy(age, 13);
  const enforced = enforceOutputPolicy(sampleOutput(), { isMinor: policy.isMinor, depth: "standard" });
  return presentAnalysis({
    id,
    createdAt: new Date("2026-11-27T10:15:30.123Z"),
    promptVersion: PROMPT_VERSION,
    model: "claude-opus-5-5",
    policy,
    depth: "standard",
    output: enforced.output,
    itemsRemoved: enforced.itemsRemoved,
  });
}

writeFileSync(new URL("analysis-adult.json", target), JSON.stringify(build(31, "8d0f6c1e-6a52-4f87-9a0e-2b1f3f6f9a11"), null, 2));
writeFileSync(new URL("analysis-teen.json", target), JSON.stringify(build(15, "2c7e9b3a-1d44-4c1b-8f2e-7a9d0e5b4c22"), null, 2));
writeFileSync(
  new URL("error-image-rejected.json", target),
  JSON.stringify(
    {
      error: {
        code: "image_rejected",
        message: "RAWFACE analyses one person at a time. Please use a photo with only you in it.",
        details: {
          issues: [{ type: "multiple_people", severity: "blocking", description: "Two people are visible." }],
          retakeGuidance: "Use a photo with only you in it.",
        },
      },
    },
    null,
    2,
  ),
);
console.log("fixtures written");

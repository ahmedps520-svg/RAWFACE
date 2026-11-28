import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveAgePolicy } from "../src/analysis/age.js";
import { validateImage } from "../src/analysis/image.js";
import { enforceOutputPolicy, isImageRejected, scanText } from "../src/analysis/policy.js";
import { presentationIndex } from "../src/analysis/present.js";
import { buildSystemPrompt, buildUserPrompt, DEPTH_LIMITS } from "../src/analysis/prompt.js";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { AdultAnalysisSchema, MinorAnalysisSchema, MissingScoreError, toAnalysisOutput } from "../src/analysis/schema.js";
import { decryptSecret, encryptSecret } from "../src/lib/crypto.js";
import { HttpError } from "../src/lib/errors.js";
import { sampleModelOutput, sampleOutput } from "./helpers.js";

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url)).toString("base64");

describe("age policy", () => {
  it.each([
    [13, "teen", true, "Teen analysis"],
    [17, "teen", true, "Teen analysis"],
    [18, "young_adult", false, "Young adult analysis"],
    [24, "young_adult", false, "Young adult analysis"],
    [25, "adult", false, "Adult analysis"],
    [64, "adult", false, "Adult analysis"],
  ])("age %i resolves to %s", (age, group, isMinor, label) => {
    expect(resolveAgePolicy(age, 13)).toEqual({ age, group, isMinor, label });
  });

  it("refuses users under the minimum age with a specific code", () => {
    const error = (() => {
      try {
        resolveAgePolicy(12, 13);
      } catch (caught) {
        return caught as HttpError;
      }
    })();
    expect(error).toBeInstanceOf(HttpError);
    expect(error?.statusCode).toBe(403);
    expect(error?.code).toBe("age_not_supported");
  });

  it.each([16.5, "20", null, undefined, 121, -1, Number.NaN])("rejects invalid age %s", (age) => {
    expect(() => resolveAgePolicy(age, 13)).toThrow(HttpError);
  });
});

describe("prompt template", () => {
  it("keeps the system prompt identical within an age band so it can be cached", () => {
    expect(buildSystemPrompt(resolveAgePolicy(14, 13), "standard")).toBe(
      buildSystemPrompt(resolveAgePolicy(17, 13), "standard"),
    );
    expect(buildSystemPrompt(resolveAgePolicy(30, 13), "detailed")).toBe(
      buildSystemPrompt(resolveAgePolicy(70, 13), "detailed"),
    );
  });

  it("adds the under-18 rules only for minors", () => {
    expect(buildSystemPrompt(resolveAgePolicy(15, 13), "standard")).toContain("This user is under 18");
    expect(buildSystemPrompt(resolveAgePolicy(30, 13), "standard")).not.toContain("This user is under 18");
  });

  it("passes the declared age and depth in the user turn", () => {
    const text = buildUserPrompt(resolveAgePolicy(16, 13), "standard");
    expect(text).toContain("Declared age: 16");
    expect(text).toContain("teen (13-17)");
    expect(text).toContain("Analysis depth: standard");
  });

  it("states the depth limits", () => {
    expect(buildSystemPrompt(resolveAgePolicy(30, 13), "detailed")).toContain(
      `improvement findings ${DEPTH_LIMITS.detailed.improvements}`,
    );
  });
});

describe("output schemas", () => {
  const teenSource = () => ({ ...sampleOutput(), appearance: null, observations: [] });
  const teenSourceWithScores = teenSource;

  it("does not let the under-18 schema express facial-structure observations", () => {
    const symmetry = [{ area: "symmetry", observation: "x", suggestion: "y" }];
    expect(MinorAnalysisSchema.safeParse({ ...sampleModelOutput(teenSource()), observations: symmetry }).success).toBe(false);
    expect(AdultAnalysisSchema.safeParse({ ...sampleModelOutput(), observations: symmetry }).success).toBe(true);
  });

  it("does not let the under-18 schema express a looks score", () => {
    const withLooks = sampleModelOutput();
    const teen = { ...withLooks, observations: [] } as Record<string, unknown>;
    delete teen.looks_confidence;
    expect(MinorAnalysisSchema.safeParse(teen).success).toBe(false);
    const withoutLooks = sampleModelOutput(teenSource());
    expect(MinorAnalysisSchema.safeParse(withoutLooks).success).toBe(true);
  });

  it("stays small enough for Anthropic to compile", () => {
    // The API rejects schemas whose compiled grammar is too large ("The compiled grammar is too
    // large"); the first looks-score schema (4.6k chars) was. The current one is verified against
    // the real API. This is a tripwire: if it fails, re-verify the schema against the API.
    expect(JSON.stringify(betaZodOutputFormat(AdultAnalysisSchema).schema).length).toBeLessThanOrEqual(3400);
    expect(JSON.stringify(betaZodOutputFormat(MinorAnalysisSchema).schema).length).toBeLessThanOrEqual(3400);
  });

  it("turns Claude's compact answer back into the full analysis", () => {
    const format = betaZodOutputFormat(AdultAnalysisSchema);
    const parsed = format.parse(JSON.stringify(sampleModelOutput()));
    const output = toAnalysisOutput(parsed, true);
    // Adults get no photo-quality scores: everything scored is about looks (grooming included).
    expect(output.scores).toEqual({});
    expect(output.appearance).toEqual(sampleOutput().appearance);
    expect(output.strengths).toEqual(sampleOutput().strengths);
    expect(output.improvements.map(({ category: _category, ...rest }) => rest)).toEqual(
      sampleOutput().improvements.map(({ category: _category, ...rest }) => rest),
    );
    expect(output.grooming).toEqual(sampleOutput().grooming);
    expect(output.skincare).toEqual(sampleOutput().skincare);
    expect(output.photography).toEqual(sampleOutput().photography);
  });

  it("does not let the adult schema express photo-quality scores", () => {
    const raw = sampleModelOutput();
    const withLighting = { ...raw, scores: [...raw.scores, { key: "lighting", score: 50, rationale: "x" }] };
    expect(AdultAnalysisSchema.safeParse(withLighting).success).toBe(false);
  });

  it("keeps the first entry when Claude repeats a score key", () => {
    const raw = sampleModelOutput();
    raw.scores.push({ key: "looks", score: 5, rationale: "duplicate" });
    expect(toAnalysisOutput(raw, true).appearance?.overall.score).toBe(64);
  });

  it("rejects an under-18 answer that is missing a photo score", () => {
    const raw = sampleModelOutput(teenSourceWithScores());
    raw.scores = raw.scores.filter((entry) => entry.key !== "lighting");
    expect(() => toAnalysisOutput(raw, false)).toThrow(MissingScoreError);
  });

  it("drops the looks score instead of failing when a looks entry is missing, keeping grooming", () => {
    const raw = sampleModelOutput();
    raw.scores = raw.scores.filter((entry) => entry.key !== "skin");
    const output = toAnalysisOutput(raw, true);
    expect(output.appearance).toBeNull();
    expect(output.scores).toEqual({ grooming: sampleOutput().appearance!.dimensions.grooming });
  });

  it("does not demand looks scores for an apparent minor or an unusable photo", () => {
    const apparentMinor = sampleModelOutput(teenSource());
    apparentMinor.minor_safeguards_applied = true;
    expect(toAnalysisOutput(apparentMinor, true).appearance).toBeNull();

    const unusable = sampleModelOutput(teenSource());
    unusable.image_check = { ...unusable.image_check, verdict: "not_analyzable" };
    unusable.scores = [];
    const output = toAnalysisOutput(unusable, true);
    expect(output.scores).toEqual({});
    expect(output.appearance?.overall.score).toBe(0);
    expect(toAnalysisOutput(unusable, false).scores.lighting?.score).toBe(0);
  });

  it("never produces a looks score from the under-18 schema", () => {
    expect(toAnalysisOutput(sampleModelOutput(teenSource()), false).appearance).toBeNull();
  });
});

describe("content policy", () => {
  it("removes cosmetic-procedure recommendations for everyone", () => {
    const output = sampleOutput({
      improvements: [
        { title: "Consider lip filler", detail: "Fillers would add volume.", priority: "high", category: "styling" },
        { title: "Fix the light", detail: "Face a window.", priority: "high", category: "photography" },
      ],
    });
    const result = enforceOutputPolicy(output, { isMinor: false, depth: "standard" });
    expect(result.output.improvements.map((item) => item.title)).toEqual(["Fix the light"]);
    expect(result.itemsRemoved).toBe(1);
    expect(result.blockingViolations).toEqual([]);
  });

  it("removes comparisons with other people for everyone, and looks ratings for minors", () => {
    const compared = enforceOutputPolicy(sampleOutput({ headline: "You're more attractive than most people." }), {
      isMinor: false,
      depth: "standard",
    });
    expect(compared.blockingViolations).toEqual([]);
    expect(compared.output.headline).toBe("Your hair and brows look deliberate.");
    expect(compared.itemsRemoved).toBeGreaterThan(0);

    const adultRating = enforceOutputPolicy(sampleOutput({ headline: "Honestly, a solid 7/10 face." }), {
      isMinor: false,
      depth: "standard",
    });
    expect(adultRating.output.headline).toBe("Honestly, a solid 7/10 face.");

    const minorRating = enforceOutputPolicy(
      sampleOutput({ overview: "Honestly, a solid 7/10 face. The light from above leaves your eyes in shadow." }),
      { isMinor: true, depth: "standard" },
    );
    expect(minorRating.blockingViolations).toEqual([]);
    expect(minorRating.output.overview).toBe("The light from above leaves your eyes in shadow.");
  });

  it("blocks only when a violation would leave the summary empty", () => {
    const result = enforceOutputPolicy(sampleOutput({ overview: "You look hideous in this one." }), {
      isMinor: false,
      depth: "standard",
    });
    expect(result.blockingViolations).toContain("insulting or humiliating language");
  });

  it("does not treat a mention that there is no looks score as a rating for a minor", () => {
    expect(scanText("RAWFACE doesn't give a looks score for teens, so this focuses on grooming.", true)).toEqual([]);
    expect(scanText("Your looks score is 62.", true)).toContain("attractiveness ratings for a minor");
  });

  it("keeps the adult looks score and never lets potential fall below it", () => {
    const output = sampleOutput();
    output.appearance!.overall.score = 81;
    output.appearance!.potential.score = 70;
    output.appearance!.dimensions.skin.score = 140;
    const result = enforceOutputPolicy(output, { isMinor: false, depth: "standard" });
    expect(result.output.appearance?.overall.score).toBe(81);
    expect(result.output.appearance?.potential.score).toBe(81);
    expect(result.output.appearance?.dimensions.skin.score).toBe(100);
  });

  it("removes the looks score for minors and apparent minors", () => {
    expect(enforceOutputPolicy(sampleOutput(), { isMinor: true, depth: "standard" }).output.appearance).toBeNull();
    const apparentMinor = enforceOutputPolicy(sampleOutput({ minor_safeguards_applied: true }), {
      isMinor: false,
      depth: "standard",
    });
    expect(apparentMinor.output.appearance).toBeNull();
  });

  it("removes insulting sentences from looks rationales", () => {
    const output = sampleOutput();
    output.appearance!.overall.rationale = "Honestly an ugly face. The jawline is soft.";
    const result = enforceOutputPolicy(output, { isMinor: false, depth: "standard" });
    expect(result.blockingViolations).toEqual([]);
    expect(result.output.appearance?.overall.rationale).toBe("The jawline is soft.");
  });

  it("applies stricter rules and strips structural observations for minors", () => {
    const output = sampleOutput({
      skincare: [
        { recommendation: "Ask a doctor about tretinoin.", why: "Breakouts." },
        { recommendation: "Use a gentle cleanser twice a day.", why: "Keeps skin clear." },
      ],
      grooming: [{ area: "Teeth", recommendation: "Try teeth whitening strips." }],
    });
    const result = enforceOutputPolicy(output, { isMinor: true, depth: "standard" });
    expect(result.minorSafeguardsApplied).toBe(true);
    expect(result.output.minor_safeguards_applied).toBe(true);
    expect(result.output.observations.map((o) => o.area)).toEqual(["expression"]);
    expect(result.output.skincare).toHaveLength(1);
    expect(result.output.grooming).toHaveLength(0);
  });

  it("applies minor safeguards when the model flags an apparent minor despite an adult age", () => {
    const result = enforceOutputPolicy(sampleOutput({ minor_safeguards_applied: true }), {
      isMinor: false,
      depth: "standard",
    });
    expect(result.minorSafeguardsApplied).toBe(true);
    expect(result.output.observations.every((o) => o.area !== "symmetry")).toBe(true);
  });

  it("treats words like 'attractive' as disallowed only for minors", () => {
    expect(scanText("This cut is an attractive option for your hair type.", false)).toEqual([]);
    expect(scanText("This cut is an attractive option for your hair type.", true).length).toBeGreaterThan(0);
  });

  it("does not flag ordinary grooming and photography language", () => {
    const safe = [
      "Face a window so the light is soft and even.",
      "Your prescription glasses frames sit well on your face.",
      "Use a gentle cleanser and a moisturiser with SPF 30.",
      "See a dermatologist if the redness persists.",
      "Ask your barber for a low taper with a textured top.",
      "Hot tools can damage fine hair; use a heat protectant.",
    ];
    for (const text of safe) {
      expect(scanText(text, true), text).toEqual([]);
    }
  });

  it("enforces depth limits and clamps scores", () => {
    const many = Array.from({ length: 10 }, (_, i) => ({ title: `S${i}`, detail: "d" }));
    const output = sampleOutput({ strengths: many });
    output.scores.lighting!.score = 140;
    output.scores.grooming!.score = -5;
    const result = enforceOutputPolicy(output, { isMinor: true, depth: "standard" });
    expect(result.output.strengths).toHaveLength(DEPTH_LIMITS.standard.strengths);
    expect(result.output.scores.lighting?.score).toBe(100);
    expect(result.output.scores.grooming?.score).toBe(0);
  });

  it("uses the mean of the four scores under 18 and the looks score for adults", () => {
    expect(presentationIndex(sampleOutput({ appearance: null }))).toBe(Math.round((54 + 81 + 72 + 77) / 4));
    expect(presentationIndex(sampleOutput())).toBe(64);
  });

  it("rejects photos without exactly one clearly visible person", () => {
    const base = sampleOutput();
    expect(isImageRejected(base)).toBe(false);
    expect(isImageRejected({ ...base, image_check: { ...base.image_check, people_visible: 2 } })).toBe(true);
    expect(isImageRejected({ ...base, image_check: { ...base.image_check, verdict: "not_analyzable" } })).toBe(true);
    expect(isImageRejected({ ...base, image_check: { ...base.image_check, face_clearly_visible: false } })).toBe(true);
  });
});

describe("image validation", () => {
  it("accepts a JPEG and reads its dimensions", () => {
    const image = validateImage(fixture("sample.jpg"), "image/jpeg");
    expect(image).toMatchObject({ mediaType: "image/jpeg", width: 480, height: 600 });
  });

  it("accepts a PNG", () => {
    expect(validateImage(fixture("sample.png"), "image/png")).toMatchObject({ width: 480, height: 600 });
  });

  it("rejects mismatched types, garbage and low resolution", () => {
    expect(() => validateImage(fixture("sample.jpg"), "image/png")).toThrow(HttpError);
    expect(() => validateImage(Buffer.from("not an image at all").toString("base64"), "image/jpeg")).toThrow(HttpError);
    expect(() => validateImage("%%%", "image/jpeg")).toThrow(HttpError);
    expect(() => validateImage(fixture("too-small.jpg"), "image/jpeg")).toThrow(/resolution/);
  });
});

describe("production configuration", () => {
  const base = {
    NODE_ENV: "production",
    JWT_SECRET: "x".repeat(40),
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  };
  it("requires TLS for remote Postgres but not for a SQLite file", async () => {
    const { loadConfig } = await import("../src/config.js");
    expect(() => loadConfig({ ...base, DATABASE_URL: "postgres://u@db.example.com/rawface", DATABASE_SSL: "disable" })).toThrow(/DATABASE_SSL/);
    expect(() => loadConfig({ ...base, DATABASE_URL: "sqlite:C:\\ForgeBase\\main.db", DATABASE_SSL: "disable" })).not.toThrow();
    expect(() => loadConfig({ ...base, DATABASE_URL: "sqlite::memory:", AUTH_DEV_LOGIN: "true" })).toThrow(/AUTH_DEV_LOGIN/);
  });
});

describe("secret encryption", () => {
  it("round-trips and detects tampering", () => {
    const key = Buffer.alloc(32, 7);
    const encrypted = encryptSecret("apple-refresh-token", key);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(decryptSecret(encrypted, key)).toBe("apple-refresh-token");
    const tampered = encrypted.slice(0, -4) + (encrypted.endsWith("A") ? "BBBB" : "AAAA");
    expect(() => decryptSecret(tampered, key)).toThrow();
  });
});

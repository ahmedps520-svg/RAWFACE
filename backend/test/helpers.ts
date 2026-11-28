import { readFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../src/app.js";
import { loadConfig, type AppConfig } from "../src/config.js";
import { runMigrations } from "../src/db/migrate.js";
import { openDatabase, type Database } from "../src/db/database.js";
import { APPLE_ISSUER, createAppleIdentityVerifier, type AppleAccountClient } from "../src/auth/apple.js";
import type { AnalysisModel, AnalysisModelInput, AnalysisModelResult } from "../src/analysis/claude.js";
import type { AnalysisOutput, ModelOutput } from "../src/analysis/schema.js";
import type { TransactionVerifier, VerifiedNotification, VerifiedTransaction } from "../src/billing/appStore.js";

/** TEST_DB=sqlite runs every test on an in-memory SQLite database (the ForgeBase deployment). */
export const TEST_DIALECT: "postgres" | "sqlite" = process.env.TEST_DB === "sqlite" ? "sqlite" : "postgres";
export const TEST_DATABASE_URL =
  TEST_DIALECT === "sqlite"
    ? "sqlite::memory:"
    : (process.env.TEST_DATABASE_URL ?? "postgres://postgres@127.0.0.1:55432/rawface_test");
export const BUNDLE_ID = "com.example.rawface";

export function testConfig(overrides: Record<string, string> = {}): AppConfig {
  return loadConfig({
    NODE_ENV: "test",
    DATABASE_URL: TEST_DATABASE_URL,
    ANTHROPIC_API_KEY: "test-key-not-used",
    JWT_SECRET: "test-secret-test-secret-test-secret-123",
    DATA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    APPLE_BUNDLE_ID: BUNDLE_ID,
    FREE_DAILY_ANALYSES: "3",
    PRO_DAILY_ANALYSES: "5",
    ...overrides,
  });
}

export async function freshDatabase(): Promise<Database> {
  const db = await openDatabase({ url: TEST_DATABASE_URL, ssl: "disable", poolMax: 5 });
  if (db.dialect === "postgres") await db.exec("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
  await runMigrations(db);
  return db;
}

/** A local stand-in for Apple's JWKS so tests can mint valid-looking identity tokens. */
export async function createFakeApple() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "test-key", alg: "RS256", use: "sig" };
  const keySet = createLocalJWKSet({ keys: [jwk] });
  return {
    verifier: createAppleIdentityVerifier(BUNDLE_ID, keySet),
    async identityToken(options: { sub: string; rawNonce: string; audience?: string; issuer?: string; nonce?: string }) {
      return new SignJWT({
        nonce: options.nonce ?? createHash("sha256").update(options.rawNonce).digest("hex"),
        nonce_supported: true,
      })
        .setProtectedHeader({ alg: "RS256", kid: "test-key" })
        .setIssuer(options.issuer ?? APPLE_ISSUER)
        .setAudience(options.audience ?? BUNDLE_ID)
        .setSubject(options.sub)
        .setIssuedAt()
        .setExpirationTime("10m")
        .sign(privateKey);
    },
  };
}

export const noopAppleAccounts: AppleAccountClient = {
  configured: false,
  async exchangeAuthorizationCode() {
    return null;
  },
  async revokeRefreshToken() {},
};

/** A well-formed model output used to drive the pipeline in tests. */
export function sampleOutput(overrides: Partial<AnalysisOutput> = {}): AnalysisOutput {
  return {
    image_check: {
      people_visible: 1,
      face_clearly_visible: true,
      verdict: "analyzable",
      issues: [],
      retake_guidance: "",
    },
    minor_safeguards_applied: false,
    appearance: {
      overall: { score: 64, rationale: "Balanced proportions and clear eyes; a soft jawline holds the score back." },
      potential: { score: 72, rationale: "A sharper haircut and better skin care would add definition." },
      confidence: "high",
      dimensions: {
        facial_harmony: { score: 66, rationale: "Features sit in good proportion to each other." },
        symmetry: { score: 70, rationale: "Close left-right balance; slight head tilt." },
        skin: { score: 58, rationale: "Some shine and uneven tone on the forehead." },
        facial_definition: { score: 55, rationale: "The jawline is soft and the cheekbones read flat in this light." },
        eye_area: { score: 68, rationale: "Clear eyes and tidy brows." },
        grooming: { score: 77, rationale: "Clean edges on the haircut; brows are tidy." },
      },
    },
    headline: "Strong grooming let down by flat overhead light.",
    overview: "Your hair and brows look deliberate. The light from above leaves your eyes in shadow.",
    overall_assessment: "In my opinion the fastest win is the lighting: face a window and the photo improves immediately.",
    scores: {
      lighting: { score: 54, rationale: "Overhead light casts shadows under the brow line." },
      image_clarity: { score: 81, rationale: "Eyes are in focus with mild noise in the background." },
      composition: { score: 72, rationale: "Slightly low camera angle and a busy background." },
      grooming: { score: 77, rationale: "Clean edges on the haircut; brows are tidy." },
    },
    observations: [
      { area: "symmetry", observation: "The head tilt makes the left side look lower.", suggestion: "Level the camera." },
      { area: "expression", observation: "The expression reads as tense.", suggestion: "Relax the jaw before the shot." },
    ],
    strengths: [{ title: "Well-kept haircut", detail: "The fade is clean and recent." }],
    improvements: [
      { title: "Fix the light", detail: "Face a window at eye level.", priority: "high", category: "photography" },
    ],
    hairstyle: {
      current_assessment: "A short textured crop that suits your hair density.",
      suggestions: [
        { name: "Textured crop with low taper", rationale: "Keeps volume on top.", how_to_ask: "Ask for a low taper and point-cut top.", maintenance: "medium" },
      ],
    },
    grooming: [{ area: "Brows", recommendation: "Keep tidying stray hairs between the brows." }],
    skincare: [{ recommendation: "Use a light moisturiser with SPF in the morning.", why: "The forehead shows some shine." }],
    photography: [{ tip: "Hold the camera at eye level, arm's length or further.", why: "Avoids lens distortion." }],
    action_plan: [{ timeframe: "today", action: "Retake the photo facing a window." }],
    ...overrides,
  };
}

/**
 * The same analysis in the compact shape Claude returns (see `toAnalysisOutput`): looks entries
 * only when it has an appearance block (adults), photo and grooming scores otherwise (under 18).
 */
export function sampleModelOutput(source: AnalysisOutput = sampleOutput()): ModelOutput {
  const { appearance } = source;
  const looks = appearance
    ? [
        { key: "looks", ...appearance.overall },
        { key: "potential", ...appearance.potential },
        ...Object.entries(appearance.dimensions).map(([key, value]) => ({ key, ...value })),
      ]
    : [];
  return {
    image_check: source.image_check,
    minor_safeguards_applied: source.minor_safeguards_applied,
    headline: source.headline,
    overview: source.overview,
    overall_assessment: source.overall_assessment,
    scores: appearance ? looks : Object.entries(source.scores).map(([key, value]) => ({ key, ...value })),
    ...(appearance ? { looks_confidence: appearance.confidence } : {}),
    observations: source.observations,
    findings: [
      ...source.strengths.map((item) => ({ kind: "strength", priority: "medium", ...item })),
      ...source.improvements.map(({ title, detail, priority }) => ({ kind: "improvement", title, detail, priority })),
    ],
    hairstyle: source.hairstyle,
    tips: [
      ...source.grooming.map((item) => ({ kind: "grooming", title: item.area, detail: item.recommendation })),
      ...source.skincare.map((item) => ({ kind: "skincare", title: item.recommendation, detail: item.why })),
      ...source.photography.map((item) => ({ kind: "photography", title: item.tip, detail: item.why })),
    ],
    action_plan: source.action_plan,
  } as ModelOutput;
}

export class StubModel implements AnalysisModel {
  calls: AnalysisModelInput[] = [];
  constructor(public responses: (AnalysisOutput | Error)[]) {}
  async analyze(input: AnalysisModelInput): Promise<AnalysisModelResult> {
    this.calls.push(input);
    const next = this.responses.length > 1 ? this.responses.shift()! : this.responses[0]!;
    if (next instanceof Error) throw next;
    return {
      output: structuredClone(next),
      model: "claude-opus-5-5",
      usage: { inputTokens: 1500, outputTokens: 900, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 },
    };
  }
}

export class StubTransactionVerifier implements TransactionVerifier {
  configured = true;
  transactions = new Map<string, VerifiedTransaction>();
  notifications = new Map<string, VerifiedNotification>();
  async verifyTransaction(jws: string) {
    const transaction = this.transactions.get(jws);
    if (!transaction) {
      const { TransactionVerificationError } = await import("../src/billing/appStore.js");
      throw new TransactionVerificationError("unknown test transaction");
    }
    return transaction;
  }
  async verifyNotification(payload: string) {
    const notification = this.notifications.get(payload);
    if (!notification) {
      const { TransactionVerificationError } = await import("../src/billing/appStore.js");
      throw new TransactionVerificationError("unknown test notification");
    }
    return notification;
  }
}

export const sampleJpegBase64 = () =>
  readFileSync(new URL("./fixtures/sample.jpg", import.meta.url)).toString("base64");

export interface TestContext {
  app: FastifyInstance;
  db: Database;
  config: AppConfig;
  model: StubModel;
  apple: Awaited<ReturnType<typeof createFakeApple>>;
  transactions: StubTransactionVerifier;
}

export async function createTestContext(options: { model?: StubModel; config?: Record<string, string> } = {}): Promise<TestContext> {
  const config = testConfig(options.config);
  const db = await freshDatabase();
  const apple = await createFakeApple();
  const model = options.model ?? new StubModel([sampleOutput()]);
  const transactions = new StubTransactionVerifier();
  const app = await buildApp({
    config,
    db,
    analysisModel: model,
    appleVerifier: apple.verifier,
    appleAccounts: noopAppleAccounts,
    transactionVerifier: transactions,
  });
  return { app, db, config, model, apple, transactions };
}

export async function signIn(ctx: TestContext, sub = "001234.apple.user") {
  const rawNonce = randomBytes(16).toString("hex");
  const identityToken = await ctx.apple.identityToken({ sub, rawNonce });
  const response = await ctx.app.inject({ method: "POST", url: "/v1/auth/apple", payload: { identityToken, rawNonce } });
  if (response.statusCode !== 200) throw new Error(`sign-in failed: ${response.body}`);
  return response.json() as { accessToken: string; refreshToken: string; user: { id: string } };
}

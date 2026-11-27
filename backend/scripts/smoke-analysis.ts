/**
 * End-to-end smoke test against the real Claude API.
 *
 * Boots the full RAWFACE HTTP app in-process (real Postgres, real Claude, developer sign-in),
 * uploads a photo exactly the way the iOS app does, and prints the analysis.
 *
 *   npm run smoke -- ./my-selfie.jpg --age 29 [--depth detailed]
 *
 * Requires ANTHROPIC_API_KEY and DATABASE_URL. Costs one real analysis.
 */
import { readFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { openDatabase } from "../src/db/database.js";
import { runMigrations } from "../src/db/migrate.js";
import { createAppleIdentityVerifier, type AppleAccountClient } from "../src/auth/apple.js";
import { ClaudeAnalysisModel, createAnthropicClient } from "../src/analysis/claude.js";
import { createTransactionVerifier } from "../src/billing/appStore.js";
import { upsertSubscription } from "../src/db/subscriptions.js";

const args = process.argv.slice(2);
const photoPath = args.find((arg) => !arg.startsWith("--"));
const flag = (name: string) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};
if (!photoPath) {
  console.error("usage: npm run smoke -- <photo.jpg> --age <age> [--depth standard|detailed]");
  process.exit(1);
}
const age = Number(flag("age") ?? "30");
const depth = (flag("depth") ?? "standard") as "standard" | "detailed";

const config = loadConfig({
  NODE_ENV: "development",
  JWT_SECRET: randomBytes(32).toString("hex"),
  DATA_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
  APPLE_BUNDLE_ID: "com.example.rawface",
  ...process.env,
  AUTH_DEV_LOGIN: "true",
  LOG_LEVEL: "warn",
});

const db = await openDatabase(config.database);
await runMigrations(db);
const noApple: AppleAccountClient = { configured: false, exchangeAuthorizationCode: async () => null, revokeRefreshToken: async () => {} };
const app = await buildApp({
  config: { ...config, env: "test" },
  db,
  analysisModel: new ClaudeAnalysisModel(createAnthropicClient(config.anthropic.apiKey), {
    model: config.anthropic.model,
    timeoutMs: config.anthropic.timeoutMs,
    enableFallbacks: config.anthropic.enableFallbacks,
  }),
  appleVerifier: createAppleIdentityVerifier(config.apple.bundleId),
  appleAccounts: noApple,
  transactionVerifier: createTransactionVerifier({ rootCertificates: [], bundleId: config.apple.bundleId, appAppleId: undefined, allowedEnvironments: [] }),
});

try {
  const login = await app.inject({ method: "POST", url: "/v1/auth/dev", payload: { handle: "smoke" } });
  const { accessToken, user } = login.json() as { accessToken: string; user: { id: string } };
  if (depth === "detailed") {
    // Detailed analyses require PRO; grant a short-lived local entitlement for the smoke test.
    await upsertSubscription(db, {
      originalTransactionId: `smoke-${user.id}`,
      userId: user.id,
      productId: config.apple.proProductIds[0]!,
      environment: "LocalTesting",
      expiresAt: new Date(Date.now() + 3_600_000),
      revokedAt: null,
    });
  }
  const bytes = readFileSync(photoPath);
  const mediaType = bytes[0] === 0x89 ? "image/png" : "image/jpeg";
  console.log(`Analysing ${photoPath} (${(bytes.length / 1024).toFixed(0)} KB, age ${age}, ${depth}) with ${config.anthropic.model}...`);
  const started = Date.now();
  const response = await app.inject({
    method: "POST",
    url: "/v1/analyses",
    headers: { authorization: `Bearer ${accessToken}` },
    payload: { image: { data: bytes.toString("base64"), mediaType }, age, consent: { processing: true }, depth },
  });
  console.log(`HTTP ${response.statusCode} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  console.log(JSON.stringify(response.json(), null, 2));
  const usage = await db.query(
    "SELECT status, attempts, input_tokens, output_tokens, cache_read_input_tokens, latency_ms FROM analysis_requests ORDER BY created_at DESC LIMIT 1",
  );
  console.log("usage record:", usage.rows[0]);
  process.exitCode = response.statusCode === 200 ? 0 : 1;
} finally {
  await app.close();
  await db.close();
}

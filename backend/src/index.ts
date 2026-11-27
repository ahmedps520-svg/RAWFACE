import { loadConfig, ConfigError } from "./config.js";
import { buildApp } from "./app.js";
import { openDatabase } from "./db/database.js";
import { runMigrations } from "./db/migrate.js";
import { deleteExpiredRefreshTokens } from "./db/refreshTokens.js";
import { createAppleAccountClient, createAppleIdentityVerifier } from "./auth/apple.js";
import { ClaudeAnalysisModel, createAnthropicClient } from "./analysis/claude.js";
import { createTransactionVerifier, loadAppleRootCertificates } from "./billing/appStore.js";

async function main(): Promise<void> {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(error.message);
      process.exit(1);
    }
    throw error;
  }

  const db = await openDatabase(config.database);
  await runMigrations(db, (message) => console.log(message));

  const rootCertificates = await loadAppleRootCertificates(config.apple.rootCaDir);
  const transactionVerifier = createTransactionVerifier({
    rootCertificates,
    bundleId: config.apple.bundleId,
    appAppleId: config.apple.appAppleId,
    allowedEnvironments: config.apple.allowedEnvironments,
  });

  const app = await buildApp({
    config,
    db,
    analysisModel: new ClaudeAnalysisModel(createAnthropicClient(config.anthropic.apiKey), {
      model: config.anthropic.model,
      timeoutMs: config.anthropic.timeoutMs,
      enableFallbacks: config.anthropic.enableFallbacks,
    }),
    appleVerifier: createAppleIdentityVerifier(config.apple.bundleId),
    appleAccounts: createAppleAccountClient({
      bundleId: config.apple.bundleId,
      teamId: config.apple.teamId,
      keyId: config.apple.siwaKeyId,
      privateKey: config.apple.siwaPrivateKey,
    }),
    transactionVerifier,
  });

  if (!config.anthropic.apiKey) {
    app.log.warn("ANTHROPIC_API_KEY is not set: analyses return 503 ai_not_configured until it is.");
  }
  if (!config.apple.bundleId) {
    app.log.warn("APPLE_BUNDLE_ID is not set: Sign in with Apple and purchases are unavailable until it is.");
  }
  if (!transactionVerifier.configured) {
    app.log.warn(
      "StoreKit verification is not configured (missing Apple root certificates or APPLE_APP_APPLE_ID). Subscriptions cannot be verified.",
    );
  }

  const cleanup = setInterval(() => {
    deleteExpiredRefreshTokens(db).catch((error: unknown) => app.log.error({ err: error }, "token cleanup failed"));
  }, 6 * 60 * 60 * 1000);
  cleanup.unref();

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, "shutting down");
    clearInterval(cleanup);
    await app.close();
    await db.close();
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));

  await app.listen({ host: config.host, port: config.port });
}

main().catch((error: unknown) => {
  console.error("fatal startup error:", error);
  process.exit(1);
});

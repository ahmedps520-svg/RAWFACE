import { z } from "zod";

const booleanFromEnv = z
  .enum(["true", "false", "1", "0", "yes", "no"])
  .transform((value) => value === "true" || value === "1" || value === "yes");

const csv = z
  .string()
  .transform((value) =>
    value
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0),
  );

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().default("0.0.0.0"),
  PORT: z.coerce.number().int().positive().default(8080),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  TRUST_PROXY: booleanFromEnv.default(false),
  PUBLIC_BASE_URL: z.string().url().optional(),
  // Set automatically by Render; used when PUBLIC_BASE_URL is not given.
  RENDER_EXTERNAL_URL: z.string().url().optional(),
  SUPPORT_EMAIL: z.string().email().default("support@example.com"),

  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DATABASE_SSL: z.enum(["disable", "require", "no-verify"]).default("disable"),
  DATABASE_POOL_MAX: z.coerce.number().int().positive().default(10),

  // May be empty while a deployment is being set up: analyses then return 503 ai_not_configured.
  ANTHROPIC_API_KEY: z.string().default(""),
  ANTHROPIC_MODEL: z.string().default("claude-opus-5-5"),
  ANTHROPIC_TIMEOUT_MS: z.coerce.number().int().positive().default(150_000),
  ANTHROPIC_ENABLE_FALLBACKS: booleanFromEnv.default(true),
  // Hard ceiling for one analysis request, including a corrective retry (0 = none). Set below the
  // host's request limit, e.g. 110000 on ForgeBase, whose functions stop after 120 s.
  ANALYSIS_DEADLINE_MS: z.coerce.number().int().nonnegative().default(0),

  JWT_SECRET: z.string().min(32, "JWT_SECRET must be at least 32 characters"),
  ACCESS_TOKEN_TTL_SECONDS: z.coerce.number().int().positive().default(3600),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(60),
  DATA_ENCRYPTION_KEY: z
    .string()
    .refine((value) => Buffer.from(value, "base64").length === 32, {
      message: "DATA_ENCRYPTION_KEY must be 32 random bytes, base64-encoded (openssl rand -base64 32)",
    }),

  // May be empty while a deployment is being set up: Sign in with Apple and purchases then return 503.
  APPLE_BUNDLE_ID: z.string().default(""),
  APPLE_TEAM_ID: z.string().optional(),
  APPLE_SIWA_KEY_ID: z.string().optional(),
  APPLE_SIWA_PRIVATE_KEY: z.string().optional(),
  APPLE_APP_APPLE_ID: z.coerce.number().int().positive().optional(),
  APPLE_ROOT_CA_DIR: z.string().default("./certs"),
  APPSTORE_ALLOWED_ENVIRONMENTS: csv.default(["Production", "Sandbox"]),
  PRO_PRODUCT_IDS: csv.default(["rawface.pro.monthly", "rawface.pro.yearly"]),

  FREE_DAILY_ANALYSES: z.coerce.number().int().nonnegative().default(3),
  PRO_DAILY_ANALYSES: z.coerce.number().int().nonnegative().default(20),
  MIN_USER_AGE: z.coerce.number().int().min(13).default(13),

  AUTH_DEV_LOGIN: booleanFromEnv.default(false),
});

export type Env = z.infer<typeof EnvSchema>;

export interface AppConfig {
  env: Env["NODE_ENV"];
  host: string;
  port: number;
  logLevel: Env["LOG_LEVEL"];
  trustProxy: boolean;
  publicBaseUrl: string;
  supportEmail: string;
  database: { url: string; ssl: Env["DATABASE_SSL"]; poolMax: number };
  anthropic: { apiKey: string; model: string; timeoutMs: number; enableFallbacks: boolean; analysisDeadlineMs: number };
  auth: {
    jwtSecret: string;
    accessTokenTtlSeconds: number;
    refreshTokenTtlDays: number;
    devLogin: boolean;
  };
  dataEncryptionKey: Buffer;
  apple: {
    bundleId: string;
    teamId: string | undefined;
    siwaKeyId: string | undefined;
    siwaPrivateKey: string | undefined;
    appAppleId: number | undefined;
    rootCaDir: string;
    allowedEnvironments: string[];
    proProductIds: string[];
  };
  limits: { freeDailyAnalyses: number; proDailyAnalyses: number; minUserAge: number };
}

export class ConfigError extends Error {}

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join(".")}: ${issue.message}`)
      .join("\n");
    throw new ConfigError(`Invalid environment configuration:\n${details}`);
  }
  const env = parsed.data;

  if (env.NODE_ENV === "production") {
    if (env.AUTH_DEV_LOGIN) {
      throw new ConfigError("AUTH_DEV_LOGIN must never be enabled in production.");
    }
    const unsafeEnvironments = env.APPSTORE_ALLOWED_ENVIRONMENTS.filter(
      (name) => name === "Xcode" || name === "LocalTesting",
    );
    if (unsafeEnvironments.length > 0) {
      throw new ConfigError(
        `APPSTORE_ALLOWED_ENVIRONMENTS includes unsigned environments (${unsafeEnvironments.join(", ")}) in production.`,
      );
    }
    const isSqlite = env.DATABASE_URL.startsWith("sqlite:"); // a local file: there is no network connection to encrypt
    if (!isSqlite && env.DATABASE_SSL === "disable" && !/@(localhost|127\.0\.0\.1)[:/]/.test(env.DATABASE_URL)) {
      throw new ConfigError("DATABASE_SSL=disable is only allowed for a local database in production.");
    }
  }

  const siwaParts = [env.APPLE_TEAM_ID, env.APPLE_SIWA_KEY_ID, env.APPLE_SIWA_PRIVATE_KEY];
  const siwaConfigured = siwaParts.filter(Boolean).length;
  if (siwaConfigured !== 0 && siwaConfigured !== 3) {
    throw new ConfigError(
      "APPLE_TEAM_ID, APPLE_SIWA_KEY_ID and APPLE_SIWA_PRIVATE_KEY must be set together (or all left empty).",
    );
  }

  return {
    env: env.NODE_ENV,
    host: env.HOST,
    port: env.PORT,
    logLevel: env.LOG_LEVEL,
    trustProxy: env.TRUST_PROXY,
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? env.RENDER_EXTERNAL_URL ?? `http://localhost:${env.PORT}`).replace(/\/$/, ""),
    supportEmail: env.SUPPORT_EMAIL,
    database: { url: env.DATABASE_URL, ssl: env.DATABASE_SSL, poolMax: env.DATABASE_POOL_MAX },
    anthropic: {
      apiKey: env.ANTHROPIC_API_KEY,
      model: env.ANTHROPIC_MODEL,
      timeoutMs: env.ANTHROPIC_TIMEOUT_MS,
      enableFallbacks: env.ANTHROPIC_ENABLE_FALLBACKS,
      analysisDeadlineMs: env.ANALYSIS_DEADLINE_MS,
    },
    auth: {
      jwtSecret: env.JWT_SECRET,
      accessTokenTtlSeconds: env.ACCESS_TOKEN_TTL_SECONDS,
      refreshTokenTtlDays: env.REFRESH_TOKEN_TTL_DAYS,
      devLogin: env.AUTH_DEV_LOGIN,
    },
    dataEncryptionKey: Buffer.from(env.DATA_ENCRYPTION_KEY, "base64"),
    apple: {
      bundleId: env.APPLE_BUNDLE_ID,
      teamId: env.APPLE_TEAM_ID,
      siwaKeyId: env.APPLE_SIWA_KEY_ID,
      // Private keys pasted into env files usually have literal "\n" sequences.
      siwaPrivateKey: env.APPLE_SIWA_PRIVATE_KEY?.replace(/\\n/g, "\n"),
      appAppleId: env.APPLE_APP_APPLE_ID,
      rootCaDir: env.APPLE_ROOT_CA_DIR,
      allowedEnvironments: env.APPSTORE_ALLOWED_ENVIRONMENTS,
      proProductIds: env.PRO_PRODUCT_IDS,
    },
    limits: {
      freeDailyAnalyses: env.FREE_DAILY_ANALYSES,
      proDailyAnalyses: env.PRO_DAILY_ANALYSES,
      minUserAge: env.MIN_USER_AGE,
    },
  };
}

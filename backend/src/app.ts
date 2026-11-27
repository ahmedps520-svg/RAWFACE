import Fastify, { type FastifyError, type FastifyInstance } from "fastify";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import type { AppConfig } from "./config.js";
import type { Database } from "./db/database.js";
import type { AppleAccountClient, AppleIdentityVerifier } from "./auth/apple.js";
import { TokenService } from "./auth/tokens.js";
import type { AnalysisModel } from "./analysis/claude.js";
import { AnalysisService } from "./analysis/service.js";
import type { TransactionVerifier } from "./billing/appStore.js";
import { HttpError } from "./lib/errors.js";
import { accountRoutes } from "./routes/account.js";
import { analysisRoutes } from "./routes/analyses.js";
import { authRoutes } from "./routes/auth.js";
import { publicRoutes } from "./routes/public.js";
import { subscriptionRoutes } from "./routes/subscriptions.js";

export interface AppDeps {
  config: AppConfig;
  db: Database;
  analysisModel: AnalysisModel;
  appleVerifier: AppleIdentityVerifier;
  appleAccounts: AppleAccountClient;
  transactionVerifier: TransactionVerifier;
}

export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config } = deps;
  const app = Fastify({
    trustProxy: config.trustProxy,
    bodyLimit: 256 * 1024,
    requestTimeout: config.anthropic.timeoutMs * 2 + 10_000,
    logger:
      config.env === "test"
        ? false
        : {
            level: config.logLevel,
            // Never log request bodies (photos) or credentials.
            redact: ["req.headers.authorization", "req.headers.cookie"],
            ...(config.env === "development"
              ? { transport: { target: "pino-pretty", options: { translateTime: "HH:MM:ss", ignore: "pid,hostname" } } }
              : {}),
          },
  });

  await app.register(helmet, { global: true });
  await app.register(rateLimit, {
    global: true,
    max: 120,
    timeWindow: "1 minute",
    errorResponseBuilder: (_request, context) => ({
      statusCode: 429,
      error: {
        code: "rate_limited",
        message: "Too many requests. Please slow down and try again shortly.",
        details: { retryAfterSeconds: Math.ceil(context.ttl / 1000) },
      },
    }),
  });

  app.setErrorHandler((error: FastifyError | HttpError, request, reply) => {
    if (error instanceof HttpError) {
      return reply.code(error.statusCode).send({
        error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) },
      });
    }
    const status = error.statusCode ?? 500;
    if (status === 429) return reply.code(429).send(error);
    if (error.code === "FST_ERR_CTP_BODY_TOO_LARGE") {
      return reply.code(413).send({ error: { code: "payload_too_large", message: "The upload is too large." } });
    }
    if (status >= 400 && status < 500) {
      return reply.code(status).send({ error: { code: "invalid_request", message: "The request was not valid." } });
    }
    request.log.error({ err: error }, "unhandled error");
    return reply.code(500).send({ error: { code: "internal_error", message: "Something went wrong. Please try again." } });
  });

  app.setNotFoundHandler((_request, reply) =>
    reply.code(404).send({ error: { code: "not_found", message: "Not found." } }),
  );

  const tokens = new TokenService(
    deps.db,
    config.auth.jwtSecret,
    config.auth.accessTokenTtlSeconds,
    config.auth.refreshTokenTtlDays,
  );
  const analysisService = new AnalysisService(deps.db, deps.analysisModel, config);
  const extended = { ...deps, tokens, analysisService };

  await app.register(async (scope) => publicRoutes(scope, deps));
  await app.register(async (scope) => authRoutes(scope, extended));
  await app.register(async (scope) => accountRoutes(scope, extended));
  await app.register(async (scope) => analysisRoutes(scope, extended));
  await app.register(async (scope) => subscriptionRoutes(scope, extended));

  return app;
}

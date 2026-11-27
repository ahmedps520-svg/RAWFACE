import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.js";
import { AGE_GROUP_LABELS } from "../analysis/age.js";
import { ANALYSIS_DISCLAIMER } from "../analysis/present.js";
import { PROMPT_VERSION } from "../analysis/prompt.js";
import { privacyPolicy, renderLegalHtml, termsOfService } from "../legal/content.js";

export async function publicRoutes(app: FastifyInstance, deps: AppDeps): Promise<void> {
  const { config, pool, transactionVerifier } = deps;

  app.get("/health", async () => ({ status: "ok" }));

  app.get("/health/ready", async (_request, reply) => {
    try {
      await pool.query("SELECT 1");
      return {
        status: "ready",
        ai: config.anthropic.apiKey ? "configured" : "not_configured",
        signInWithApple: config.apple.bundleId ? "configured" : "not_configured",
        billing: transactionVerifier.configured ? "configured" : "not_configured",
      };
    } catch {
      return reply.code(503).send({ status: "unavailable" });
    }
  });

  /** Non-secret runtime configuration the app reads at launch. */
  app.get("/v1/config", async () => ({
    minimumAge: config.limits.minUserAge,
    ageGroups: AGE_GROUP_LABELS,
    proProductIds: config.apple.proProductIds,
    limits: { freeDailyAnalyses: config.limits.freeDailyAnalyses, proDailyAnalyses: config.limits.proDailyAnalyses },
    promptVersion: PROMPT_VERSION,
    disclaimer: ANALYSIS_DISCLAIMER,
    supportEmail: config.supportEmail,
    legal: {
      privacyPolicyUrl: `${config.publicBaseUrl}/legal/privacy`,
      termsUrl: `${config.publicBaseUrl}/legal/terms`,
    },
  }));

  app.get("/legal/privacy", async (_request, reply) =>
    reply.type("text/html; charset=utf-8").send(renderLegalHtml(privacyPolicy(config.supportEmail))),
  );
  app.get("/legal/terms", async (_request, reply) =>
    reply.type("text/html; charset=utf-8").send(renderLegalHtml(termsOfService(config.supportEmail))),
  );
}

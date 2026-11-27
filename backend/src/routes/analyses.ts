import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.js";
import { requireUser, userIdOf } from "../auth/plugin.js";
import type { TokenService } from "../auth/tokens.js";
import { resolveAgePolicy } from "../analysis/age.js";
import { validateImage } from "../analysis/image.js";
import type { AnalysisService } from "../analysis/service.js";
import { HttpError } from "../lib/errors.js";
import { INVOCATION_HEADER, invocationSignal } from "../lib/invocationSignals.js";
import { parseBody } from "../lib/validation.js";

const AnalysisBody = z.object({
  image: z.object({
    data: z.string().min(1),
    mediaType: z.enum(["image/jpeg", "image/png"]),
  }),
  // Validated by resolveAgePolicy so out-of-range values get specific error codes.
  age: z.unknown(),
  consent: z.object({
    processing: z.boolean(),
  }),
  depth: z.enum(["standard", "detailed"]).default("standard"),
});

export async function analysisRoutes(
  app: FastifyInstance,
  deps: AppDeps & { tokens: TokenService; analysisService: AnalysisService },
): Promise<void> {
  const { config, tokens, analysisService } = deps;
  const authenticate = requireUser(tokens);

  app.post(
    "/v1/analyses",
    {
      preHandler: authenticate,
      bodyLimit: 8 * 1024 * 1024,
      config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
    },
    async (request, reply) => {
      const userId = userIdOf(request);
      if (!config.anthropic.apiKey) {
        throw new HttpError(503, "ai_not_configured", "Analysis isn't available yet. The server is still being set up.");
      }
      const body = parseBody(AnalysisBody, request.body);
      if (!body.consent.processing) {
        throw new HttpError(
          422,
          "consent_required",
          "Please confirm that RAWFACE may process this photo before starting the analysis.",
        );
      }
      const policy = resolveAgePolicy(body.age, config.limits.minUserAge);
      const image = validateImage(body.image.data, body.image.mediaType);

      const abort = new AbortController();
      const onClose = () => {
        if (!reply.raw.writableFinished) abort.abort();
      };
      reply.raw.once("close", onClose);
      try {
        return await analysisService.analyze({
          userId,
          image,
          policy,
          depth: body.depth,
          log: request.log,
          // Also stop when the hosting platform cancels the invocation (e.g. ForgeBase).
          signal: (() => {
            const hostSignal = invocationSignal(request.headers[INVOCATION_HEADER]);
            return hostSignal ? AbortSignal.any([abort.signal, hostSignal]) : abort.signal;
          })(),
        });
      } finally {
        reply.raw.off("close", onClose);
      }
    },
  );

  app.get("/v1/analyses/quota", { preHandler: authenticate }, async (request) => {
    return analysisService.quotaStatus(userIdOf(request));
  });
}

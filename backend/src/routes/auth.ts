import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.js";
import { AppleTokenError } from "../auth/apple.js";
import type { TokenService } from "../auth/tokens.js";
import { setAppleRefreshToken, upsertUserByAppleSub } from "../db/users.js";
import { encryptSecret } from "../lib/crypto.js";
import { HttpError, unauthorized } from "../lib/errors.js";
import { parseBody } from "../lib/validation.js";

const AppleSignInBody = z.object({
  identityToken: z.string().min(20).max(8000),
  rawNonce: z.string().min(16).max(256),
  authorizationCode: z.string().min(1).max(2000).optional(),
});

const RefreshBody = z.object({ refreshToken: z.string().min(20).max(512) });

const DevSignInBody = z.object({ handle: z.string().regex(/^[a-z0-9_-]{1,32}$/).default("local") });

const authRateLimit = { rateLimit: { max: 20, timeWindow: "1 minute" } };

export async function authRoutes(app: FastifyInstance, deps: AppDeps & { tokens: TokenService }): Promise<void> {
  const { config, pool, appleVerifier, appleAccounts, tokens } = deps;

  app.post("/v1/auth/apple", { config: authRateLimit }, async (request) => {
    if (!config.apple.bundleId) {
      throw new HttpError(503, "auth_not_configured", "Sign in isn't available yet. The server is still being set up.");
    }
    const body = parseBody(AppleSignInBody, request.body);
    let identity;
    try {
      identity = await appleVerifier.verify(body.identityToken, body.rawNonce);
    } catch (error) {
      if (error instanceof AppleTokenError) {
        request.log.warn({ reason: error.message }, "rejected Apple identity token");
        throw unauthorized("Sign in with Apple could not be verified. Please try again.");
      }
      throw error;
    }

    const user = await upsertUserByAppleSub(pool, identity.sub);
    const isNewUser = user.created_at.getTime() === user.last_seen_at.getTime();

    // Keep an (encrypted) Apple refresh token so account deletion can revoke the Apple credential.
    if (body.authorizationCode && appleAccounts.configured) {
      try {
        const appleRefreshToken = await appleAccounts.exchangeAuthorizationCode(body.authorizationCode);
        if (appleRefreshToken) {
          await setAppleRefreshToken(pool, user.id, encryptSecret(appleRefreshToken, config.dataEncryptionKey));
        }
      } catch (error) {
        request.log.error({ err: error }, "Apple authorization code exchange failed");
      }
    }

    const pair = await tokens.issuePair(user.id);
    return { ...pair, user: { id: user.id, createdAt: user.created_at.toISOString() }, isNewUser };
  });

  app.post("/v1/auth/refresh", { config: authRateLimit }, async (request) => {
    const body = parseBody(RefreshBody, request.body);
    const { userId, tokens: pair } = await tokens.rotate(body.refreshToken);
    return { ...pair, user: { id: userId } };
  });

  app.post("/v1/auth/logout", { config: authRateLimit }, async (request, reply) => {
    const body = parseBody(RefreshBody, request.body);
    await tokens.revoke(body.refreshToken);
    return reply.code(204).send();
  });

  if (config.auth.devLogin) {
    app.log.warn("AUTH_DEV_LOGIN is enabled: /v1/auth/dev issues tokens without Sign in with Apple. Never use in production.");
    app.post("/v1/auth/dev", { config: authRateLimit }, async (request) => {
      if (config.env === "production") throw new HttpError(404, "not_found", "Not found.");
      const body = parseBody(DevSignInBody, request.body);
      const user = await upsertUserByAppleSub(pool, `dev:${body.handle}`);
      const pair = await tokens.issuePair(user.id);
      return { ...pair, user: { id: user.id, createdAt: user.created_at.toISOString() }, isNewUser: false };
    });
  }
}

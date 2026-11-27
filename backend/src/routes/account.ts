import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.js";
import { requireUser, userIdOf } from "../auth/plugin.js";
import type { TokenService } from "../auth/tokens.js";
import type { AnalysisService } from "../analysis/service.js";
import { getEntitlement } from "../billing/entitlements.js";
import { usageSummary } from "../db/analysisRequests.js";
import { deleteUser, findUserById, touchUser } from "../db/users.js";
import { decryptSecret } from "../lib/crypto.js";
import { unauthorized } from "../lib/errors.js";

export async function accountRoutes(
  app: FastifyInstance,
  deps: AppDeps & { tokens: TokenService; analysisService: AnalysisService },
): Promise<void> {
  const { config, pool, appleAccounts, tokens, analysisService } = deps;
  const authenticate = requireUser(tokens);

  app.get("/v1/me", { preHandler: authenticate }, async (request) => {
    const userId = userIdOf(request);
    const user = await findUserById(pool, userId);
    if (!user) throw unauthorized("This account no longer exists.");
    await touchUser(pool, userId);
    const [entitlement, quota, usage] = await Promise.all([
      getEntitlement(pool, userId, config),
      analysisService.quotaStatus(userId),
      usageSummary(pool, userId),
    ]);
    return {
      user: { id: user.id, createdAt: user.created_at.toISOString() },
      entitlement,
      quota,
      usage,
    };
  });

  /**
   * Permanently deletes the account: revokes the Sign in with Apple credential (when the
   * server holds a refresh token for it), then deletes the user row, which cascades to
   * tokens, subscriptions and usage records. Photos and analyses live only on the device.
   */
  app.delete("/v1/me", { preHandler: authenticate }, async (request, reply) => {
    const userId = userIdOf(request);
    const user = await findUserById(pool, userId);
    if (user?.apple_refresh_token_enc && appleAccounts.configured) {
      try {
        await appleAccounts.revokeRefreshToken(decryptSecret(user.apple_refresh_token_enc, config.dataEncryptionKey));
      } catch (error) {
        // Deletion must not be blocked by Apple being unreachable; the user can also
        // remove RAWFACE under Settings > Apple ID > Sign in with Apple.
        request.log.error({ err: error }, "Apple credential revocation failed during account deletion");
      }
    }
    await deleteUser(pool, userId);
    request.log.info("account deleted");
    return reply.code(204).send();
  });
}

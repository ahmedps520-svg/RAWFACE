import { z } from "zod";
import type { FastifyInstance } from "fastify";
import type { AppDeps } from "../app.js";
import { requireUser, userIdOf } from "../auth/plugin.js";
import type { TokenService } from "../auth/tokens.js";
import { TransactionVerificationError, type VerifiedTransaction } from "../billing/appStore.js";
import { getEntitlement } from "../billing/entitlements.js";
import { findSubscription, upsertSubscription } from "../db/subscriptions.js";
import { findUserById } from "../db/users.js";
import { HttpError } from "../lib/errors.js";
import { parseBody } from "../lib/validation.js";

const SyncBody = z.object({ signedTransactions: z.array(z.string().min(20).max(20_000)).min(1).max(20) });
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const NotificationBody = z.object({ signedPayload: z.string().min(20).max(100_000) });

export async function subscriptionRoutes(app: FastifyInstance, deps: AppDeps & { tokens: TokenService }): Promise<void> {
  const { config, pool, transactionVerifier, tokens } = deps;
  const authenticate = requireUser(tokens);

  function assertOurProduct(transaction: VerifiedTransaction): boolean {
    return transaction.bundleId === config.apple.bundleId && config.apple.proProductIds.includes(transaction.productId);
  }

  /**
   * The app posts `Transaction.jwsRepresentation` for its current entitlements after a purchase,
   * on launch and on restore. Each JWS is verified against Apple's certificate chain.
   */
  app.post("/v1/subscriptions/sync", { preHandler: authenticate }, async (request) => {
    const userId = userIdOf(request);
    if (!transactionVerifier.configured) {
      throw new HttpError(503, "billing_unavailable", "Purchases can't be verified right now. Please try again later.");
    }
    const body = parseBody(SyncBody, request.body);
    const results: { transactionId: string | null; status: string }[] = [];

    for (const jws of body.signedTransactions) {
      let transaction: VerifiedTransaction;
      try {
        transaction = await transactionVerifier.verifyTransaction(jws);
      } catch (error) {
        if (!(error instanceof TransactionVerificationError)) throw error;
        request.log.warn({ reason: error.message }, "rejected StoreKit transaction");
        results.push({ transactionId: null, status: "invalid" });
        continue;
      }
      if (!assertOurProduct(transaction)) {
        results.push({ transactionId: transaction.transactionId, status: "ignored" });
        continue;
      }
      // Purchases made in the app carry the RAWFACE user id as appAccountToken; refuse to
      // attach one user's purchase to another account.
      if (transaction.appAccountToken && transaction.appAccountToken !== userId.toLowerCase()) {
        results.push({ transactionId: transaction.transactionId, status: "belongs_to_another_account" });
        continue;
      }
      const stored = await upsertSubscription(pool, {
        originalTransactionId: transaction.originalTransactionId,
        userId,
        productId: transaction.productId,
        environment: transaction.environment,
        expiresAt: transaction.expiresAt,
        revokedAt: transaction.revokedAt,
      });
      results.push({ transactionId: transaction.transactionId, status: stored ? "applied" : "belongs_to_another_account" });
    }

    return { entitlement: await getEntitlement(pool, userId, config), results };
  });

  /** App Store Server Notifications V2: renewals, expirations, refunds and revocations. */
  app.post("/v1/appstore/notifications", async (request, reply) => {
    if (!transactionVerifier.configured) return reply.code(503).send();
    const body = parseBody(NotificationBody, request.body);
    let notification;
    try {
      notification = await transactionVerifier.verifyNotification(body.signedPayload);
    } catch (error) {
      if (error instanceof TransactionVerificationError) {
        request.log.warn({ reason: error.message }, "rejected App Store notification");
        return reply.code(400).send();
      }
      throw error;
    }
    const transaction = notification.transaction;
    if (transaction && assertOurProduct(transaction)) {
      const existing = await findSubscription(pool, transaction.originalTransactionId);
      let ownerId = existing?.user_id ?? null;
      if (!ownerId && transaction.appAccountToken && UUID_PATTERN.test(transaction.appAccountToken)) {
        ownerId = (await findUserById(pool, transaction.appAccountToken))?.id ?? null;
      }
      if (ownerId) {
        await upsertSubscription(pool, {
          originalTransactionId: transaction.originalTransactionId,
          userId: ownerId,
          productId: transaction.productId,
          environment: transaction.environment,
          expiresAt: transaction.expiresAt,
          revokedAt:
            transaction.revokedAt ?? (notification.notificationType === "REFUND" ? new Date() : null),
        });
      }
      request.log.info(
        { type: notification.notificationType, subtype: notification.subtype, matchedUser: Boolean(ownerId) },
        "processed App Store notification",
      );
    }
    return reply.code(200).send();
  });
}

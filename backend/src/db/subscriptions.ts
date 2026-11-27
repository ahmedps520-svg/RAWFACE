import type { Queryable } from "./pool.js";

export interface SubscriptionRow {
  original_transaction_id: string;
  user_id: string;
  product_id: string;
  environment: string;
  expires_at: Date | null;
  revoked_at: Date | null;
  updated_at: Date;
}

export interface SubscriptionUpsert {
  originalTransactionId: string;
  userId: string;
  productId: string;
  environment: string;
  expiresAt: Date | null;
  revokedAt: Date | null;
}

/**
 * Inserts or refreshes a subscription. A transaction already bound to a different user is
 * never transferred; the function returns null in that case so the caller can reject it.
 */
export async function upsertSubscription(db: Queryable, sub: SubscriptionUpsert): Promise<SubscriptionRow | null> {
  const result = await db.query<SubscriptionRow>(
    `INSERT INTO subscriptions (original_transaction_id, user_id, product_id, environment, expires_at, revoked_at)
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (original_transaction_id) DO UPDATE
       SET product_id = EXCLUDED.product_id,
           environment = EXCLUDED.environment,
           -- Never move an expiry backwards because an older transaction was replayed.
           expires_at = GREATEST(subscriptions.expires_at, EXCLUDED.expires_at),
           revoked_at = EXCLUDED.revoked_at,
           updated_at = now()
       WHERE subscriptions.user_id = EXCLUDED.user_id
     RETURNING *`,
    [sub.originalTransactionId, sub.userId, sub.productId, sub.environment, sub.expiresAt, sub.revokedAt],
  );
  return result.rows[0] ?? null;
}

export async function findSubscription(db: Queryable, originalTransactionId: string): Promise<SubscriptionRow | null> {
  const result = await db.query<SubscriptionRow>(
    "SELECT * FROM subscriptions WHERE original_transaction_id = $1",
    [originalTransactionId],
  );
  return result.rows[0] ?? null;
}

export async function findActiveSubscription(db: Queryable, userId: string): Promise<SubscriptionRow | null> {
  const result = await db.query<SubscriptionRow>(
    `SELECT * FROM subscriptions
     WHERE user_id = $1 AND revoked_at IS NULL AND expires_at > now()
     ORDER BY expires_at DESC LIMIT 1`,
    [userId],
  );
  return result.rows[0] ?? null;
}

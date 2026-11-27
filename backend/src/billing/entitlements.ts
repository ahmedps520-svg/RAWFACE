import type { AppConfig } from "../config.js";
import type { Queryable } from "../db/database.js";
import { findActiveSubscription } from "../db/subscriptions.js";

export type Tier = "free" | "pro";

export interface Entitlement {
  tier: Tier;
  productId: string | null;
  expiresAt: string | null;
  dailyAnalysisLimit: number;
}

export async function getEntitlement(db: Queryable, userId: string, config: AppConfig): Promise<Entitlement> {
  const subscription = await findActiveSubscription(db, userId);
  if (subscription && config.apple.proProductIds.includes(subscription.product_id)) {
    return {
      tier: "pro",
      productId: subscription.product_id,
      expiresAt: subscription.expires_at?.toISOString() ?? null,
      dailyAnalysisLimit: config.limits.proDailyAnalyses,
    };
  }
  return { tier: "free", productId: null, expiresAt: null, dailyAnalysisLimit: config.limits.freeDailyAnalyses };
}

import type { Queryable } from "./pool.js";

export type AnalysisStatus = "pending" | "succeeded" | "image_rejected" | "refused" | "policy_blocked" | "failed";

export interface AnalysisUsage {
  inputTokens: number;
  outputTokens: number;
  cacheReadInputTokens: number;
  cacheCreationInputTokens: number;
}

export async function failAbandonedRequests(db: Queryable, userId: string): Promise<void> {
  await db.query(
    `UPDATE analysis_requests SET status = 'failed', error_code = 'abandoned', completed_at = now()
     WHERE user_id = $1 AND status = 'pending' AND created_at < now() - interval '5 minutes'`,
    [userId],
  );
}

export async function countPending(db: Queryable, userId: string): Promise<number> {
  const result = await db.query<{ count: string }>(
    "SELECT count(*) FROM analysis_requests WHERE user_id = $1 AND status = 'pending'",
    [userId],
  );
  return Number(result.rows[0]?.count ?? 0);
}

/** Analyses that count toward the rolling 24-hour quota: successful ones plus any in flight. */
export async function quotaWindow(
  db: Queryable,
  userId: string,
): Promise<{ used: number; oldest: Date | null }> {
  const result = await db.query<{ used: string; oldest: Date | null }>(
    `SELECT count(*) AS used, min(created_at) AS oldest FROM analysis_requests
     WHERE user_id = $1 AND status IN ('succeeded', 'pending') AND created_at > now() - interval '24 hours'`,
    [userId],
  );
  return { used: Number(result.rows[0]?.used ?? 0), oldest: result.rows[0]?.oldest ?? null };
}

export async function insertPendingRequest(
  db: Queryable,
  row: { userId: string; ageGroup: string; depth: string; promptVersion: string },
): Promise<string> {
  const result = await db.query<{ id: string }>(
    `INSERT INTO analysis_requests (user_id, status, age_group, depth, prompt_version)
     VALUES ($1, 'pending', $2, $3, $4) RETURNING id`,
    [row.userId, row.ageGroup, row.depth, row.promptVersion],
  );
  return result.rows[0]!.id;
}

export async function completeRequest(
  db: Queryable,
  id: string,
  outcome: {
    status: Exclude<AnalysisStatus, "pending">;
    model?: string | null;
    attempts: number;
    usage: AnalysisUsage;
    policyItemsRemoved?: number;
    latencyMs: number;
    errorCode?: string | null;
  },
): Promise<void> {
  await db.query(
    `UPDATE analysis_requests SET
       status = $2, model = $3, attempts = $4,
       input_tokens = $5, output_tokens = $6, cache_read_input_tokens = $7, cache_creation_input_tokens = $8,
       policy_items_removed = $9, latency_ms = $10, error_code = $11, completed_at = now()
     WHERE id = $1`,
    [
      id,
      outcome.status,
      outcome.model ?? null,
      outcome.attempts,
      outcome.usage.inputTokens,
      outcome.usage.outputTokens,
      outcome.usage.cacheReadInputTokens,
      outcome.usage.cacheCreationInputTokens,
      outcome.policyItemsRemoved ?? 0,
      outcome.latencyMs,
      outcome.errorCode ?? null,
    ],
  );
}

export interface UsageSummary {
  analysesLast30Days: number;
  inputTokensLast30Days: number;
  outputTokensLast30Days: number;
}

export async function usageSummary(db: Queryable, userId: string): Promise<UsageSummary> {
  const result = await db.query<{ analyses: string; input_tokens: string | null; output_tokens: string | null }>(
    `SELECT count(*) FILTER (WHERE status = 'succeeded') AS analyses,
            sum(input_tokens) AS input_tokens, sum(output_tokens) AS output_tokens
     FROM analysis_requests WHERE user_id = $1 AND created_at > now() - interval '30 days'`,
    [userId],
  );
  const row = result.rows[0];
  return {
    analysesLast30Days: Number(row?.analyses ?? 0),
    inputTokensLast30Days: Number(row?.input_tokens ?? 0),
    outputTokensLast30Days: Number(row?.output_tokens ?? 0),
  };
}

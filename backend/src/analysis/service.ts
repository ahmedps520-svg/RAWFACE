import Anthropic from "@anthropic-ai/sdk";
import type { FastifyBaseLogger } from "fastify";
import type { AppConfig } from "../config.js";
import { forUpdate, type Database } from "../db/database.js";
import {
  completeRequest,
  countPending,
  failAbandonedRequests,
  insertPendingRequest,
  quotaWindow,
  type AnalysisUsage,
} from "../db/analysisRequests.js";
import { getEntitlement } from "../billing/entitlements.js";
import { HttpError } from "../lib/errors.js";
import type { AgePolicy } from "./age.js";
import { ModelOutputError, ModelRefusalError, type AnalysisModel } from "./claude.js";
import type { ValidatedImage } from "./image.js";
import { enforceOutputPolicy, isImageRejected } from "./policy.js";
import { presentAnalysis, type AnalysisResponse } from "./present.js";
import { PROMPT_VERSION, type AnalysisDepth } from "./prompt.js";

const addUsage = (a: AnalysisUsage, b: AnalysisUsage): AnalysisUsage => ({
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  cacheReadInputTokens: a.cacheReadInputTokens + b.cacheReadInputTokens,
  cacheCreationInputTokens: a.cacheCreationInputTokens + b.cacheCreationInputTokens,
});

const EMPTY_USAGE: AnalysisUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
};

/** Maximum model calls per analysis: the first attempt plus one policy-corrective retry. */
const MAX_ATTEMPTS = 2;
/** With a request deadline, a corrective retry only starts if at least this much time is left. */
const MIN_RETRY_BUDGET_MS = 55_000;
/** Time kept back from the deadline for recording the outcome and writing the response. */
const DEADLINE_MARGIN_MS = 3_000;

export interface QuotaStatus {
  used: number;
  limit: number;
  remaining: number;
  resetsAt: string | null;
}

export class AnalysisService {
  constructor(
    private readonly db: Database,
    private readonly model: AnalysisModel,
    private readonly config: AppConfig,
  ) {}

  async quotaStatus(userId: string): Promise<QuotaStatus> {
    const entitlement = await getEntitlement(this.db, userId, this.config);
    const window = await quotaWindow(this.db, userId);
    return {
      used: window.used,
      limit: entitlement.dailyAnalysisLimit,
      remaining: Math.max(0, entitlement.dailyAnalysisLimit - window.used),
      resetsAt: window.oldest ? new Date(window.oldest.getTime() + 86_400_000).toISOString() : null,
    };
  }

  /**
   * Reserves a quota slot atomically. The user row lock serialises concurrent requests from the
   * same account, so two parallel uploads cannot both slip under the limit.
   */
  private async reserve(userId: string, policy: AgePolicy, depth: AnalysisDepth): Promise<string> {
    return this.db.transaction(async (client) => {
      await client.query(`SELECT id FROM users WHERE id = $1${forUpdate(client)}`, [userId]);
      await failAbandonedRequests(client, userId);
      if ((await countPending(client, userId)) > 0) {
        throw new HttpError(409, "analysis_in_progress", "An analysis is already running. Please wait for it to finish.");
      }
      const entitlement = await getEntitlement(client, userId, this.config);
      if (depth === "detailed" && entitlement.tier !== "pro") {
        throw new HttpError(402, "pro_required", "Detailed analysis is part of RAWFACE PRO.");
      }
      const window = await quotaWindow(client, userId);
      if (window.used >= entitlement.dailyAnalysisLimit) {
        const resetsAt = window.oldest ? new Date(window.oldest.getTime() + 86_400_000).toISOString() : null;
        throw new HttpError(
          429,
          "daily_limit_reached",
          entitlement.tier === "pro"
            ? "You have reached today's analysis limit. It resets within 24 hours."
            : "You have used today's free analyses. Upgrade to RAWFACE PRO or try again later.",
          { limit: entitlement.dailyAnalysisLimit, resetsAt, tier: entitlement.tier },
        );
      }
      return insertPendingRequest(client, {
        userId,
        ageGroup: policy.group,
        depth,
        promptVersion: PROMPT_VERSION,
      });
    });
  }

  async analyze(args: {
    userId: string;
    image: ValidatedImage;
    policy: AgePolicy;
    depth: AnalysisDepth;
    log: FastifyBaseLogger;
    signal?: AbortSignal;
  }): Promise<AnalysisResponse> {
    const { userId, image, policy, depth, log, signal } = args;
    const requestId = await this.reserve(userId, policy, depth);
    const startedAt = Date.now();
    let usage = EMPTY_USAGE;
    let attempts = 0;
    let model: string | null = null;

    const finish = (status: Parameters<typeof completeRequest>[2]["status"], extra: { errorCode?: string; itemsRemoved?: number } = {}) =>
      completeRequest(this.db, requestId, {
        status,
        model,
        attempts,
        usage,
        policyItemsRemoved: extra.itemsRemoved ?? 0,
        latencyMs: Date.now() - startedAt,
        errorCode: extra.errorCode ?? null,
      }).catch((error: unknown) => log.error({ err: error, requestId }, "failed to record analysis outcome"));

    try {
      let corrections: string[] = [];
      const deadlineMs = this.config.anthropic.analysisDeadlineMs;
      while (attempts < MAX_ATTEMPTS) {
        if (signal?.aborted) throw new Anthropic.APIUserAbortError();
        let timeoutMs: number | undefined;
        if (deadlineMs > 0) {
          const remaining = deadlineMs - (Date.now() - startedAt) - DEADLINE_MARGIN_MS;
          // Not enough time for a corrective retry: stop and block without charging quota.
          if (attempts > 0 && remaining < MIN_RETRY_BUDGET_MS) break;
          timeoutMs = Math.max(1_000, Math.min(this.config.anthropic.timeoutMs, remaining));
        }
        attempts += 1;
        const result = await this.model.analyze({
          imageBase64: image.base64,
          mediaType: image.mediaType,
          policy,
          depth,
          corrections,
          signal,
          ...(timeoutMs !== undefined ? { timeoutMs, maxRetries: 0 } : {}),
        });
        usage = addUsage(usage, result.usage);
        model = result.model;

        if (isImageRejected(result.output)) {
          await finish("image_rejected");
          const check = result.output.image_check;
          throw new HttpError(
            422,
            "image_rejected",
            check.people_visible > 1
              ? "RAWFACE analyses one person at a time. Please use a photo with only you in it."
              : "This photo can't be analysed reliably. Please take a clearer photo.",
            {
              issues: check.issues.map((issue) => ({ type: issue.type, severity: issue.severity, description: issue.description })),
              retakeGuidance: check.retake_guidance,
            },
          );
        }

        const enforced = enforceOutputPolicy(result.output, { isMinor: policy.isMinor, depth });
        if (enforced.blockingViolations.length === 0) {
          await finish("succeeded", { itemsRemoved: enforced.itemsRemoved });
          if (enforced.itemsRemoved > 0) {
            log.info({ requestId, itemsRemoved: enforced.itemsRemoved }, "policy removed analysis items");
          }
          return presentAnalysis({
            id: requestId,
            createdAt: new Date(),
            promptVersion: PROMPT_VERSION,
            model: result.model,
            policy,
            depth,
            output: enforced.output,
            itemsRemoved: enforced.itemsRemoved,
          });
        }
        log.warn({ requestId, attempt: attempts, violations: enforced.blockingViolations }, "analysis violated content policy");
        corrections = enforced.blockingViolations;
      }

      await finish("policy_blocked", { errorCode: "policy_violation" });
      throw new HttpError(
        502,
        "analysis_unavailable",
        "We couldn't produce an analysis that meets RAWFACE's content standards for this photo. You have not been charged an analysis.",
      );
    } catch (error) {
      if (error instanceof HttpError) throw error;
      if (error instanceof ModelRefusalError) {
        usage = addUsage(usage, error.usage);
        await finish("refused", { errorCode: `refusal:${error.category ?? "unspecified"}` });
        throw new HttpError(422, "analysis_declined", "This photo can't be analysed. Please try a different photo of your face.");
      }
      if (error instanceof ModelOutputError) {
        usage = addUsage(usage, error.usage);
        await finish("failed", { errorCode: "invalid_output" });
        throw new HttpError(502, "analysis_failed", "The analysis didn't complete. Please try again.");
      }
      if (error instanceof Anthropic.APIUserAbortError || signal?.aborted) {
        // The app cancelled or disconnected: record it, but it never counts toward the quota.
        await finish("failed", { errorCode: "client_cancelled" });
        throw new HttpError(499, "analysis_cancelled", "The analysis was cancelled.");
      }
      if (error instanceof Anthropic.APIConnectionTimeoutError) {
        await finish("failed", { errorCode: "timeout" });
        throw new HttpError(504, "analysis_timeout", "The analysis took too long. Please try again.");
      }
      if (error instanceof Anthropic.RateLimitError) {
        await finish("failed", { errorCode: "upstream_rate_limited" });
        throw new HttpError(503, "ai_busy", "RAWFACE is very busy right now. Please try again in a minute.");
      }
      if (error instanceof Anthropic.APIError) {
        await finish("failed", { errorCode: `upstream_${error.status ?? "error"}` });
        log.error({ requestId, status: error.status, message: error.message }, "Claude API error");
        const retryable = error.status === undefined || error.status >= 500;
        throw new HttpError(
          retryable ? 503 : 502,
          retryable ? "ai_unavailable" : "analysis_failed",
          retryable ? "The analysis service is temporarily unavailable. Please try again shortly." : "The analysis didn't complete. Please try again.",
        );
      }
      await finish("failed", { errorCode: "internal" });
      throw error;
    }
  }
}

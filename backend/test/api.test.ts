import { randomBytes } from "node:crypto";
import Anthropic from "@anthropic-ai/sdk";
import { afterEach, describe, expect, it } from "vitest";
import { ModelRefusalError } from "../src/analysis/claude.js";
import {
  BUNDLE_ID,
  StubModel,
  createTestContext,
  sampleJpegBase64,
  sampleOutput,
  signIn,
  type TestContext,
} from "./helpers.js";

let ctx: TestContext | undefined;

afterEach(async () => {
  await ctx?.app.close();
  await ctx?.db.close();
  ctx = undefined;
});

const analysisPayload = (overrides: Record<string, unknown> = {}) => ({
  image: { data: sampleJpegBase64(), mediaType: "image/jpeg" },
  age: 30,
  consent: { processing: true },
  ...overrides,
});

async function analyze(context: TestContext, token: string, overrides: Record<string, unknown> = {}) {
  return context.app.inject({
    method: "POST",
    url: "/v1/analyses",
    headers: { authorization: `Bearer ${token}` },
    payload: analysisPayload(overrides),
  });
}

async function countRows(context: TestContext, sql: string, params: unknown[] = []) {
  const row = (await context.db.query(sql, params)).rows[0]!;
  return Number(Object.values(row)[0]);
}

describe("authentication", () => {
  it("signs in with a valid Apple identity token and returns the same user on repeat sign-in", async () => {
    ctx = await createTestContext();
    const first = await signIn(ctx, "apple-sub-1");
    const second = await signIn(ctx, "apple-sub-1");
    expect(first.accessToken).toBeTruthy();
    expect(first.refreshToken).toBeTruthy();
    expect(second.user.id).toBe(first.user.id);
  });

  it("rejects tokens with a wrong nonce, audience or issuer", async () => {
    ctx = await createTestContext();
    const rawNonce = randomBytes(16).toString("hex");
    const cases = [
      await ctx.apple.identityToken({ sub: "x", rawNonce, nonce: "0".repeat(64) }),
      await ctx.apple.identityToken({ sub: "x", rawNonce, audience: "com.attacker.app" }),
      await ctx.apple.identityToken({ sub: "x", rawNonce, issuer: "https://evil.example" }),
    ];
    for (const identityToken of cases) {
      const response = await ctx.app.inject({ method: "POST", url: "/v1/auth/apple", payload: { identityToken, rawNonce } });
      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe("unauthorized");
    }
  });

  it("rotates refresh tokens and revokes the family when an old token is reused", async () => {
    ctx = await createTestContext();
    const session = await signIn(ctx);
    const rotated = await ctx.app.inject({ method: "POST", url: "/v1/auth/refresh", payload: { refreshToken: session.refreshToken } });
    expect(rotated.statusCode).toBe(200);
    const next = rotated.json().refreshToken as string;

    const replay = await ctx.app.inject({ method: "POST", url: "/v1/auth/refresh", payload: { refreshToken: session.refreshToken } });
    expect(replay.statusCode).toBe(401);
    // Reuse detection revoked the whole family, including the newest token.
    const afterTheft = await ctx.app.inject({ method: "POST", url: "/v1/auth/refresh", payload: { refreshToken: next } });
    expect(afterTheft.statusCode).toBe(401);
  });

  it("requires a bearer token on protected routes", async () => {
    ctx = await createTestContext();
    expect((await ctx.app.inject({ method: "GET", url: "/v1/me" })).statusCode).toBe(401);
    const bad = await ctx.app.inject({ method: "GET", url: "/v1/me", headers: { authorization: "Bearer nope" } });
    expect(bad.statusCode).toBe(401);
  });

  it("does not expose the developer sign-in unless explicitly enabled", async () => {
    ctx = await createTestContext();
    expect((await ctx.app.inject({ method: "POST", url: "/v1/auth/dev", payload: {} })).statusCode).toBe(404);
  });
});

describe("analysis pipeline", () => {
  it("returns a structured analysis with the age-group label but never the exact age", async () => {
    ctx = await createTestContext();
    const { accessToken } = await signIn(ctx);
    const response = await analyze(ctx, accessToken, { age: 37 });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ageGroup).toBe("adult");
    expect(body.ageGroupLabel).toBe("Adult analysis");
    // Adults: every score is about looks. No photo-quality scores at all.
    expect(body.presentationIndex).toBe(64);
    expect(body.mainScore).toMatchObject({ kind: "looks", score: 64 });
    expect(body.appearance.potential.score).toBe(72);
    expect(body.appearance.dimensions.map((d: { key: string }) => d.key)).toEqual([
      "facial_harmony",
      "symmetry",
      "skin",
      "facial_definition",
      "eye_area",
      "grooming",
    ]);
    expect(body.scores).toEqual([]);
    expect(body.disclaimer).toMatch(/subjective opinion/);
    // The exact age must not appear anywhere in the response, as a key or as a value.
    const numbers: number[] = [];
    const keys: string[] = [];
    JSON.parse(response.body, function (key, value) {
      keys.push(key);
      if (typeof value === "number") numbers.push(value);
      return value;
    });
    expect(keys).not.toContain("age");
    expect(numbers).not.toContain(37);
    expect(ctx.model.calls[0]!.policy.age).toBe(37);

    const row = (await ctx.db.query("SELECT * FROM analysis_requests")).rows[0];
    expect(row).toMatchObject({ status: "succeeded", age_group: "adult", input_tokens: 1500, output_tokens: 900 });
  });

  it("requires explicit consent before processing a photo", async () => {
    ctx = await createTestContext();
    const { accessToken } = await signIn(ctx);
    const response = await analyze(ctx, accessToken, { consent: { processing: false } });
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe("consent_required");
    expect(ctx.model.calls).toHaveLength(0);
  });

  it("enforces the minimum age on the server", async () => {
    ctx = await createTestContext();
    const { accessToken } = await signIn(ctx);
    const response = await analyze(ctx, accessToken, { age: 12 });
    expect(response.statusCode).toBe(403);
    expect(response.json().error.code).toBe("age_not_supported");
    expect(ctx.model.calls).toHaveLength(0);
  });

  it("applies teen safeguards server-side even if the model ignores them", async () => {
    const model = new StubModel([
      sampleOutput({
        minor_safeguards_applied: false,
        improvements: [
          { title: "Botox for forehead lines", detail: "Consider injectables.", priority: "high", category: "skin" },
          { title: "Fix the light", detail: "Face a window.", priority: "high", category: "photography" },
        ],
      }),
    ]);
    ctx = await createTestContext({ model });
    const { accessToken } = await signIn(ctx);
    const response = await analyze(ctx, accessToken, { age: 15 });
    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.ageGroupLabel).toBe("Teen analysis");
    expect(body.safeguards.minorSafeguardsApplied).toBe(true);
    expect(body.improvements.map((i: { title: string }) => i.title)).toEqual(["Fix the light"]);
    expect(body.observations.some((o: { area: string }) => o.area === "symmetry")).toBe(false);
    // No looks score for teens, even if the model returned one.
    expect(body.appearance).toBeNull();
    expect(body.mainScore).toMatchObject({ kind: "presentation", label: "Presentation score", score: body.presentationIndex });
    expect(model.calls[0]!.policy.isMinor).toBe(true);
  });

  it("removes a violating sentence without regenerating the analysis", async () => {
    const model = new StubModel([sampleOutput({ headline: "You look better than most people." })]);
    ctx = await createTestContext({ model });
    const { accessToken } = await signIn(ctx);
    const response = await analyze(ctx, accessToken);
    expect(response.statusCode).toBe(200);
    expect(model.calls).toHaveLength(1);
    // The headline falls back to the first summary sentence.
    expect(response.json().headline).toBe("Your hair and brows look deliberate.");
  });

  it("regenerates once when required text violates the policy, then succeeds", async () => {
    const model = new StubModel([sampleOutput({ overview: "You look better than most people." }), sampleOutput()]);
    ctx = await createTestContext({ model });
    const { accessToken } = await signIn(ctx);
    const response = await analyze(ctx, accessToken);
    expect(response.statusCode).toBe(200);
    expect(model.calls).toHaveLength(2);
    expect(model.calls[1]!.corrections).toContain("comparisons with other people");
    const row = (await ctx.db.query("SELECT attempts, input_tokens FROM analysis_requests")).rows[0];
    expect(row).toEqual({ attempts: 2, input_tokens: 3000 });
  });

  it("respects the request deadline: bounded Claude timeout and no late retry", async () => {
    const model = new StubModel([sampleOutput({ overview: "You look better than most people." }), sampleOutput()]);
    ctx = await createTestContext({ model, config: { ANALYSIS_DEADLINE_MS: "20000" } });
    const { accessToken } = await signIn(ctx);
    const response = await analyze(ctx, accessToken);
    // 20 s leaves less than the 55 s retry budget, so the violating first attempt is blocked, not retried.
    expect(response.statusCode).toBe(502);
    expect(response.json().error.code).toBe("analysis_unavailable");
    expect(model.calls).toHaveLength(1);
    expect(model.calls[0]!.timeoutMs).toBeLessThanOrEqual(17_000);
    expect(model.calls[0]!.maxRetries).toBe(0);
    const quota = await ctx.app.inject({ method: "GET", url: "/v1/analyses/quota", headers: { authorization: `Bearer ${accessToken}` } });
    expect(quota.json().used).toBe(0);
  });

  it("blocks the analysis without charging quota if violations persist", async () => {
    const model = new StubModel([sampleOutput({ overview: "You look hideous in this one." })]);
    ctx = await createTestContext({ model });
    const { accessToken } = await signIn(ctx);
    const response = await analyze(ctx, accessToken);
    expect(response.statusCode).toBe(502);
    expect(response.json().error.code).toBe("analysis_unavailable");
    const quota = await ctx.app.inject({ method: "GET", url: "/v1/analyses/quota", headers: { authorization: `Bearer ${accessToken}` } });
    expect(quota.json()).toMatchObject({ used: 0, remaining: 3 });
  });

  it("rejects photos with more than one person and does not consume quota", async () => {
    const base = sampleOutput();
    const model = new StubModel([
      { ...base, image_check: { ...base.image_check, people_visible: 2, verdict: "not_analyzable", issues: [{ type: "multiple_people", severity: "blocking", description: "Two people are visible." }], retake_guidance: "Use a photo with only you." } },
    ]);
    ctx = await createTestContext({ model });
    const { accessToken } = await signIn(ctx);
    const response = await analyze(ctx, accessToken);
    expect(response.statusCode).toBe(422);
    const body = response.json();
    expect(body.error.code).toBe("image_rejected");
    expect(body.error.message).toMatch(/one person/);
    expect(body.error.details.issues[0].type).toBe("multiple_people");
    expect(await countRows(ctx, "SELECT count(*) FROM analysis_requests WHERE status = 'image_rejected'")).toBe(1);
  });

  it("maps a Claude refusal to a clear error", async () => {
    const model = new StubModel([
      new ModelRefusalError(null, { inputTokens: 10, outputTokens: 0, cacheReadInputTokens: 0, cacheCreationInputTokens: 0 }),
    ]);
    ctx = await createTestContext({ model });
    const { accessToken } = await signIn(ctx);
    const response = await analyze(ctx, accessToken);
    expect(response.statusCode).toBe(422);
    expect(response.json().error.code).toBe("analysis_declined");
  });

  it("enforces the free daily quota", async () => {
    ctx = await createTestContext();
    const { accessToken } = await signIn(ctx);
    for (let i = 0; i < 3; i += 1) expect((await analyze(ctx, accessToken)).statusCode).toBe(200);
    const limited = await analyze(ctx, accessToken);
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error).toMatchObject({ code: "daily_limit_reached", details: { limit: 3, tier: "free" } });
  });

  it("rejects concurrent analyses for the same user", async () => {
    ctx = await createTestContext();
    const { accessToken, user } = await signIn(ctx);
    await ctx.db.query(
      "INSERT INTO analysis_requests (user_id, status, age_group, depth, prompt_version) VALUES ($1, 'pending', 'adult', 'standard', 'x')",
      [user.id],
    );
    const response = await analyze(ctx, accessToken);
    expect(response.statusCode).toBe(409);
    expect(response.json().error.code).toBe("analysis_in_progress");
  });

  it("aborts the Claude call and refunds quota when the app disconnects", async () => {
    let sawAbort = false;
    const model = new StubModel([sampleOutput()]);
    model.analyze = (input) =>
      new Promise((_resolve, reject) => {
        input.signal?.addEventListener("abort", () => {
          sawAbort = true;
          reject(new Anthropic.APIUserAbortError());
        });
      });
    ctx = await createTestContext({ model });
    const { accessToken } = await signIn(ctx);
    const address = await ctx.app.listen({ port: 0, host: "127.0.0.1" });

    const client = new AbortController();
    const request = fetch(`${address}/v1/analyses`, {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify(analysisPayload()),
      signal: client.signal,
    }).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 300));
    client.abort();
    await request;
    await new Promise((resolve) => setTimeout(resolve, 300));

    expect(sawAbort).toBe(true);
    const row = (await ctx.db.query("SELECT status, error_code FROM analysis_requests")).rows[0];
    expect(row).toEqual({ status: "failed", error_code: "client_cancelled" });
    const quota = await ctx.app.inject({ method: "GET", url: "/v1/analyses/quota", headers: { authorization: `Bearer ${accessToken}` } });
    expect(quota.json().used).toBe(0);
  });

  it("validates image uploads", async () => {
    ctx = await createTestContext();
    const { accessToken } = await signIn(ctx);
    const response = await analyze(ctx, accessToken, { image: { data: Buffer.from("hello").toString("base64"), mediaType: "image/jpeg" } });
    expect(response.statusCode).toBe(415);
  });
});

describe("subscriptions", () => {
  function transaction(userId: string | null, overrides: Record<string, unknown> = {}) {
    return {
      originalTransactionId: "1000000000000001",
      transactionId: "1000000000000002",
      productId: "rawface.pro.monthly",
      bundleId: BUNDLE_ID,
      environment: "Sandbox",
      expiresAt: new Date(Date.now() + 30 * 86_400_000),
      revokedAt: null,
      appAccountToken: userId,
      ...overrides,
    };
  }

  it("verifies a StoreKit transaction, unlocks PRO and detailed analysis", async () => {
    ctx = await createTestContext();
    const { accessToken, user } = await signIn(ctx);
    const auth = { authorization: `Bearer ${accessToken}` };

    expect((await analyze(ctx, accessToken, { depth: "detailed" })).statusCode).toBe(402);

    ctx.transactions.transactions.set("jws-valid-transaction-0001", transaction(user.id));
    const sync = await ctx.app.inject({ method: "POST", url: "/v1/subscriptions/sync", headers: auth, payload: { signedTransactions: ["jws-valid-transaction-0001", "jws-forged-transaction-0001"] } });
    expect(sync.statusCode).toBe(200);
    expect(sync.json().entitlement).toMatchObject({ tier: "pro", productId: "rawface.pro.monthly", dailyAnalysisLimit: 5 });
    expect(sync.json().results.map((r: { status: string }) => r.status)).toEqual(["applied", "invalid"]);

    const detailed = await analyze(ctx, accessToken, { depth: "detailed" });
    expect(detailed.statusCode).toBe(200);
    expect(detailed.json().depth).toBe("detailed");
    expect(ctx.model.calls.at(-1)!.depth).toBe("detailed");
  });

  it("refuses to attach another account's purchase", async () => {
    ctx = await createTestContext();
    const { accessToken } = await signIn(ctx);
    ctx.transactions.transactions.set("jws-other-account-transaction", transaction("6f1c7a5e-0000-4000-8000-000000000000"));
    const sync = await ctx.app.inject({
      method: "POST",
      url: "/v1/subscriptions/sync",
      headers: { authorization: `Bearer ${accessToken}` },
      payload: { signedTransactions: ["jws-other-account-transaction"] },
    });
    expect(sync.json().results[0].status).toBe("belongs_to_another_account");
    expect(sync.json().entitlement.tier).toBe("free");
  });

  it("revokes PRO when App Store reports a refund", async () => {
    ctx = await createTestContext();
    const { accessToken, user } = await signIn(ctx);
    const auth = { authorization: `Bearer ${accessToken}` };
    ctx.transactions.transactions.set("jws-valid-transaction-0001", transaction(user.id));
    await ctx.app.inject({ method: "POST", url: "/v1/subscriptions/sync", headers: auth, payload: { signedTransactions: ["jws-valid-transaction-0001"] } });

    ctx.transactions.notifications.set("signed-refund-notification-0001", {
      notificationType: "REFUND",
      subtype: null,
      transaction: transaction(user.id, { revokedAt: new Date() }),
    });
    const notification = await ctx.app.inject({ method: "POST", url: "/v1/appstore/notifications", payload: { signedPayload: "signed-refund-notification-0001" } });
    expect(notification.statusCode).toBe(200);
    const forged = await ctx.app.inject({ method: "POST", url: "/v1/appstore/notifications", payload: { signedPayload: "forged-payload-xxxxxxxx" } });
    expect(forged.statusCode).toBe(400);

    const me = await ctx.app.inject({ method: "GET", url: "/v1/me", headers: auth });
    expect(me.json().entitlement.tier).toBe("free");
  });
});

describe("account", () => {
  it("reports entitlement, quota and usage", async () => {
    ctx = await createTestContext();
    const { accessToken } = await signIn(ctx);
    await analyze(ctx, accessToken);
    const me = await ctx.app.inject({ method: "GET", url: "/v1/me", headers: { authorization: `Bearer ${accessToken}` } });
    expect(me.statusCode).toBe(200);
    expect(me.json()).toMatchObject({
      entitlement: { tier: "free", dailyAnalysisLimit: 3 },
      quota: { used: 1, limit: 3, remaining: 2 },
      usage: { analysesLast30Days: 1, inputTokensLast30Days: 1500, outputTokensLast30Days: 900 },
    });
  });

  it("deletes the account and every server-side record", async () => {
    ctx = await createTestContext();
    const { accessToken, user } = await signIn(ctx);
    await analyze(ctx, accessToken);
    const auth = { authorization: `Bearer ${accessToken}` };
    const response = await ctx.app.inject({ method: "DELETE", url: "/v1/me", headers: auth });
    expect(response.statusCode).toBe(204);
    for (const table of ["users", "refresh_tokens", "analysis_requests", "subscriptions"]) {
      expect(await countRows(ctx, `SELECT count(*) FROM ${table}`), table).toBe(0);
    }
    expect((await ctx.app.inject({ method: "GET", url: "/v1/me", headers: auth })).statusCode).toBe(401);
    expect(user.id).toBeTruthy();
  });
});

describe("partially configured deployment", () => {
  it("starts without the Anthropic key or bundle id and reports them as not configured", async () => {
    ctx = await createTestContext({ config: { ANTHROPIC_API_KEY: "", APPLE_BUNDLE_ID: "", AUTH_DEV_LOGIN: "true" } });
    expect((await ctx.app.inject({ method: "GET", url: "/health/ready" })).json()).toMatchObject({
      status: "ready",
      ai: "not_configured",
      signInWithApple: "not_configured",
    });
    const apple = await ctx.app.inject({ method: "POST", url: "/v1/auth/apple", payload: {} });
    expect(apple.statusCode).toBe(503);
    expect(apple.json().error.code).toBe("auth_not_configured");

    const login = await ctx.app.inject({ method: "POST", url: "/v1/auth/dev", payload: {} });
    const analysis = await analyze(ctx, login.json().accessToken);
    expect(analysis.statusCode).toBe(503);
    expect(analysis.json().error.code).toBe("ai_not_configured");
    expect(await countRows(ctx, "SELECT count(*) FROM analysis_requests")).toBe(0);
    expect(ctx.model.calls).toHaveLength(0);
  });
});

describe("public endpoints", () => {
  it("serves configuration and legal pages", async () => {
    ctx = await createTestContext();
    const config = await ctx.app.inject({ method: "GET", url: "/v1/config" });
    expect(config.json()).toMatchObject({ minimumAge: 13, proProductIds: ["rawface.pro.monthly", "rawface.pro.yearly"] });
    const privacy = await ctx.app.inject({ method: "GET", url: "/legal/privacy" });
    expect(privacy.statusCode).toBe(200);
    expect(privacy.headers["content-type"]).toContain("text/html");
    expect(privacy.body).toContain("not use your photos to train");
    expect((await ctx.app.inject({ method: "GET", url: "/health/ready" })).json().status).toBe("ready");
  });
});

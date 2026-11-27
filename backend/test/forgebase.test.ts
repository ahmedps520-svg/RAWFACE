import { describe, expect, it } from "vitest";
import handler, { routePath, type ForgeBaseContext } from "../src/forgebase/handler.js";

const ctx: ForgeBaseContext = {
  function: { name: "api" },
  client_ip: "203.0.113.7",
  env: {
    NODE_ENV: "test",
    DATABASE_URL: "sqlite::memory:",
    JWT_SECRET: "forgebase-test-secret-forgebase-test-secret",
    DATA_ENCRYPTION_KEY: Buffer.alloc(32, 3).toString("base64"),
    APPLE_BUNDLE_ID: "com.example.rawface",
    AUTH_DEV_LOGIN: "true",
    APPLE_ROOT_CA_DIR: "/nonexistent",
    APPSTORE_ALLOWED_ENVIRONMENTS: "",
    PUBLIC_BASE_URL: "https://api.forgebase.art/p/ref/functions/v1/api",
  },
};

const call = (path: string, init?: RequestInit) =>
  handler(new Request(`http://api.forgebase.art/api${path}`, init), ctx);

describe("ForgeBase function entry", () => {
  it("maps ForgeBase paths to API routes", () => {
    expect(routePath("/api/v1/me", "api")).toBe("/v1/me");
    expect(routePath("/api", "api")).toBe("/");
    expect(routePath("/p/abc/functions/v1/api/v1/analyses", "api")).toBe("/v1/analyses");
    expect(routePath("/v1/me", "api")).toBe("/v1/me");
  });

  it("serves the API through the function handler", async () => {
    const config = await call("/v1/config");
    expect(config.status).toBe(200);
    expect(await config.json()).toMatchObject({
      minimumAge: 13,
      legal: { privacyPolicyUrl: "https://api.forgebase.art/p/ref/functions/v1/api/legal/privacy" },
    });

    const legal = await call("/legal/terms");
    expect(legal.headers.get("content-type")).toContain("text/html");

    const ready = await call("/health/ready");
    expect(await ready.json()).toMatchObject({ status: "ready", ai: "not_configured", signInWithApple: "configured" });
  });

  it("applies changed ForgeBase settings without a redeploy", async () => {
    const before = await call("/health/ready");
    expect(await before.json()).toMatchObject({ ai: "not_configured" });
    const updated: ForgeBaseContext = { ...ctx, env: { ...ctx.env, ANTHROPIC_API_KEY: "sk-ant-test" } };
    const after = await handler(new Request("http://api.forgebase.art/api/health/ready"), updated);
    expect(await after.json()).toMatchObject({ ai: "configured" });
    // Back to the original settings for the remaining tests.
    await (await call("/health/ready")).text();
  });

  it("runs authenticated flows against SQLite and keeps errors in the API format", async () => {
    const login = await call("/v1/auth/dev", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handle: "forgebase" }),
    });
    expect(login.status).toBe(200);
    const { accessToken } = (await login.json()) as { accessToken: string };

    const me = await call("/v1/me", { headers: { authorization: `Bearer ${accessToken}` } });
    expect(me.status).toBe(200);
    expect(await me.json()).toMatchObject({ entitlement: { tier: "free" }, quota: { used: 0 } });

    const analysis = await call("/v1/analyses", {
      method: "POST",
      headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json" },
      body: JSON.stringify({ image: { data: "AAAA", mediaType: "image/jpeg" }, age: 30, consent: { processing: true } }),
    });
    expect(analysis.status).toBe(503);
    expect(await analysis.json()).toMatchObject({ error: { code: "ai_not_configured" } });

    const unauthenticated = await call("/v1/me");
    expect(unauthenticated.status).toBe(401);

    const deleted = await call("/v1/me", { method: "DELETE", headers: { authorization: `Bearer ${accessToken}` } });
    expect(deleted.status).toBe(204);
    expect(await deleted.text()).toBe("");
  });
});

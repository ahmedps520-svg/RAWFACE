/**
 * ForgeBase edge-function entry point for the RAWFACE API.
 *
 * ForgeBase calls `handler(req, ctx)` for every request to
 *   https://api.forgebase.art/p/<project>/functions/v1/<function>/<path>
 * The full Fastify app (all routes, validation, auth, policies) is built once per worker and each
 * request is passed to it in-process with `app.inject`, so behaviour is identical to the Node
 * server and covered by the same tests. Data lives in SQLite via node:sqlite (DATABASE_URL=sqlite:<path>).
 */
import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { buildApp } from "../app.js";
import { loadConfig } from "../config.js";
import { createSqliteDatabase } from "../db/sqlite.js";
import { runMigrations } from "../db/migrate.js";
import { createAppleAccountClient, createAppleIdentityVerifier } from "../auth/apple.js";
import { ClaudeAnalysisModel, createAnthropicClient } from "../analysis/claude.js";
import { createTransactionVerifier, loadAppleRootCertificates } from "../billing/appStore.js";
import { INVOCATION_HEADER, registerInvocationSignal, releaseInvocationSignal } from "../lib/invocationSignals.js";

export interface ForgeBaseContext {
  env?: Record<string, string | undefined>;
  client_ip?: string;
  signal?: AbortSignal;
  function?: { name?: string };
  project?: { ref?: string; url?: string };
}

/** Headers that describe the original transport, not the response body. */
const HOP_BY_HOP = new Set(["connection", "keep-alive", "transfer-encoding", "content-length"]);

let booting: Promise<FastifyInstance> | null = null;
let bootedWith = "";

/** Fingerprint of the settings the app was built with, so edited env vars apply without a redeploy. */
const envFingerprint = (env: ForgeBaseContext["env"]) =>
  JSON.stringify(Object.entries(env ?? {}).sort(([a], [b]) => a.localeCompare(b)));

async function boot(ctx: ForgeBaseContext): Promise<FastifyInstance> {
  const config = loadConfig({ ...process.env, ...ctx.env } as NodeJS.ProcessEnv);
  if (!config.database.url.startsWith("sqlite:")) {
    throw new Error("On ForgeBase, DATABASE_URL must be sqlite:<path to the project database>.");
  }
  const db = createSqliteDatabase(config.database.url.slice("sqlite:".length));
  await runMigrations(db);
  const rootCertificates = await loadAppleRootCertificates(config.apple.rootCaDir, true);
  const app = await buildApp({
    config,
    db,
    analysisModel: new ClaudeAnalysisModel(createAnthropicClient(config.anthropic.apiKey || "not-configured"), {
      model: config.anthropic.model,
      timeoutMs: config.anthropic.timeoutMs,
      enableFallbacks: config.anthropic.enableFallbacks,
    }),
    appleVerifier: createAppleIdentityVerifier(config.apple.bundleId),
    appleAccounts: createAppleAccountClient({
      bundleId: config.apple.bundleId,
      teamId: config.apple.teamId,
      keyId: config.apple.siwaKeyId,
      privateKey: config.apple.siwaPrivateKey,
    }),
    transactionVerifier: createTransactionVerifier({
      rootCertificates,
      bundleId: config.apple.bundleId,
      appAppleId: config.apple.appAppleId,
      allowedEnvironments: config.apple.allowedEnvironments,
    }),
  });
  app.addHook("onClose", async () => db.close());
  await app.ready();
  return app;
}

/** Path below the function, e.g. "/probe/v1/analyses" or "/p/<ref>/functions/v1/api/v1/me" → "/v1/...". */
export function routePath(pathname: string, functionName: string): string {
  const marker = `/${functionName}`;
  const index = pathname.indexOf(`/functions/v1${marker}`);
  let rest = index >= 0 ? pathname.slice(index + `/functions/v1${marker}`.length) : pathname;
  if (index < 0 && (rest === marker || rest.startsWith(`${marker}/`))) rest = rest.slice(marker.length);
  return rest.length === 0 ? "/" : rest;
}

export default async function handler(req: Request, ctx: ForgeBaseContext = {}): Promise<Response> {
  const fingerprint = envFingerprint(ctx.env);
  if (booting && fingerprint !== bootedWith) {
    // Settings changed in ForgeBase: build a fresh app and retire the old one once in-flight requests end.
    const previous = booting;
    booting = null;
    setTimeout(() => void previous.then((old) => old.close()).catch(() => undefined), 150_000).unref?.();
  }
  let app: FastifyInstance;
  try {
    if (!booting) bootedWith = fingerprint;
    app = await (booting ??= boot(ctx));
  } catch (error) {
    booting = null; // retry the boot on the next request
    console.error("RAWFACE failed to start:", error);
    return Response.json(
      { error: { code: "server_misconfigured", message: "The RAWFACE server is not configured correctly." } },
      { status: 503 },
    );
  }

  const url = new URL(req.url);
  const headers: Record<string, string> = {};
  req.headers.forEach((value, key) => {
    headers[key] = value;
  });
  // The platform knows the real client address; never trust a client-supplied one.
  headers["x-forwarded-for"] = ctx.client_ip ?? "0.0.0.0";
  const invocation = randomUUID();
  headers[INVOCATION_HEADER] = invocation;
  if (ctx.signal) registerInvocationSignal(invocation, ctx.signal);

  try {
    const hasBody = req.method !== "GET" && req.method !== "HEAD";
    const response = await app.inject({
      method: req.method as "GET",
      url: routePath(url.pathname, ctx.function?.name ?? "api") + url.search,
      headers,
      ...(hasBody ? { payload: Buffer.from(await req.arrayBuffer()) } : {}),
    });
    const outgoing = new Headers();
    for (const [key, value] of Object.entries(response.headers)) {
      if (value === undefined || HOP_BY_HOP.has(key.toLowerCase())) continue;
      for (const item of Array.isArray(value) ? value : [value]) outgoing.append(key, String(item));
    }
    const noBody = response.statusCode === 204 || response.statusCode === 304 || req.method === "HEAD";
    return new Response(noBody ? null : new Uint8Array(response.rawPayload), {
      status: response.statusCode,
      headers: outgoing,
    });
  } finally {
    releaseInvocationSignal(invocation);
  }
}

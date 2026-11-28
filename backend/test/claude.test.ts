import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import Anthropic from "@anthropic-ai/sdk";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resolveAgePolicy } from "../src/analysis/age.js";
import { ClaudeAnalysisModel, ModelOutputError, ModelRefusalError } from "../src/analysis/claude.js";
import { sampleJpegBase64, sampleModelOutput, sampleOutput } from "./helpers.js";

/**
 * Exercises the real Anthropic SDK against a local HTTP endpoint that records the request,
 * to pin down the exact wire format RAWFACE sends to the Messages API.
 */
interface Captured {
  headers: IncomingMessage["headers"];
  body: Record<string, any>;
}

let server: Server;
let baseURL: string;
const captured: Captured[] = [];
let nextResponse: Record<string, unknown> = {};

function messageResponse(content: unknown[], stopReason = "end_turn", extra: Record<string, unknown> = {}) {
  return {
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-opus-5-5",
    content,
    stop_reason: stopReason,
    stop_sequence: null,
    usage: { input_tokens: 1800, output_tokens: 1200, cache_read_input_tokens: 1400, cache_creation_input_tokens: 0 },
    ...extra,
  };
}

beforeAll(async () => {
  server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => (raw += chunk));
    request.on("end", () => {
      captured.push({ headers: request.headers, body: JSON.parse(raw) });
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(nextResponse));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

const model = (enableFallbacks = true) =>
  new ClaudeAnalysisModel(new Anthropic({ apiKey: "sk-test", baseURL, maxRetries: 0 }), {
    model: "claude-opus-5-5",
    timeoutMs: 10_000,
    enableFallbacks,
  });

describe("ClaudeAnalysisModel", () => {
  it("sends a vision request with structured output, adaptive thinking, caching and fallbacks", async () => {
    const teenOutput = sampleOutput({ appearance: null });
    teenOutput.observations = teenOutput.observations.filter((item) => item.area !== "symmetry");
    nextResponse = messageResponse([
      { type: "thinking", thinking: "", signature: "sig" },
      { type: "text", text: JSON.stringify(sampleModelOutput(teenOutput)) },
    ]);
    const result = await model().analyze({
      imageBase64: sampleJpegBase64(),
      mediaType: "image/jpeg",
      policy: resolveAgePolicy(16, 13),
      depth: "standard",
    });

    const request = captured.at(-1)!;
    expect(request.headers["anthropic-beta"]).toContain("server-side-fallback-2026-07-01");
    // SDK 1.x authenticates API keys with a bearer header on API version 2026-10-21.
    expect(request.headers.authorization ?? request.headers["x-api-key"]).toContain("sk-test");
    const body = request.body;
    expect(body.model).toBe("claude-opus-5-5");
    expect(body.fallbacks).toBe("default");
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect(body.output_config.effort).toBe("medium");
    expect(body.output_config.format.type).toBe("json_schema");
    expect(body.system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(body.system[0].text).toContain("This user is under 18");
    expect(body.messages[0].content[0]).toMatchObject({ type: "image", source: { type: "base64", media_type: "image/jpeg" } });
    expect(body.messages[0].content[1].text).toContain("Declared age: 16");

    // The teen schema sent to the API can express neither a looks score nor facial-structure observations.
    const schemaText = JSON.stringify(body.output_config.format.schema);
    expect(schemaText).not.toContain("symmetry");
    expect(schemaText).not.toContain("looks");
    expect(schemaText).not.toContain("facial_harmony");
    expect(schemaText).toContain("additionalProperties");

    expect(result.output.headline).toBe(sampleOutput().headline);
    expect(result.output.scores).toEqual(sampleOutput().scores);
    expect(result.output.appearance).toBeNull();
    expect(result.usage).toEqual({ inputTokens: 1800, outputTokens: 1200, cacheReadInputTokens: 1400, cacheCreationInputTokens: 0 });
  });

  it("uses high effort for detailed analyses and can disable fallbacks", async () => {
    nextResponse = messageResponse([{ type: "text", text: JSON.stringify(sampleModelOutput()) }]);
    const result = await model(false).analyze({
      imageBase64: sampleJpegBase64(),
      mediaType: "image/jpeg",
      policy: resolveAgePolicy(40, 13),
      depth: "detailed",
    });
    const request = captured.at(-1)!;
    expect(request.body.output_config.effort).toBe("high");
    expect(request.body.fallbacks).toBeUndefined();
    // Adults: the compact looks entries come back as the full appearance block.
    expect(result.output.appearance).toEqual(sampleOutput().appearance);
    expect(JSON.stringify(request.body.output_config.format.schema)).toContain("symmetry");
    expect(JSON.stringify(request.body.output_config.format.schema)).toContain("facial_definition");
  });

  it("raises a refusal error before reading content", async () => {
    nextResponse = messageResponse([], "refusal", {
      stop_details: { type: "refusal", category: null, explanation: null },
    });
    await expect(
      model().analyze({ imageBase64: sampleJpegBase64(), mediaType: "image/jpeg", policy: resolveAgePolicy(30, 13), depth: "standard" }),
    ).rejects.toBeInstanceOf(ModelRefusalError);
  });

  it("treats truncated or schema-invalid output as an output error", async () => {
    nextResponse = messageResponse([{ type: "text", text: '{"headline": "cut' }], "max_tokens");
    await expect(
      model().analyze({ imageBase64: sampleJpegBase64(), mediaType: "image/jpeg", policy: resolveAgePolicy(30, 13), depth: "standard" }),
    ).rejects.toBeInstanceOf(ModelOutputError);

    nextResponse = messageResponse([{ type: "text", text: '{"headline": "missing everything else"}' }]);
    await expect(
      model().analyze({ imageBase64: sampleJpegBase64(), mediaType: "image/jpeg", policy: resolveAgePolicy(30, 13), depth: "standard" }),
    ).rejects.toBeInstanceOf(ModelOutputError);
  });
});

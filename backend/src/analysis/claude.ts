import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import type { AgePolicy } from "./age.js";
import type { SupportedMediaType } from "./image.js";
import { buildSystemPrompt, buildUserPrompt, type AnalysisDepth } from "./prompt.js";
import {
  AdultAnalysisSchema,
  MinorAnalysisSchema,
  toAnalysisOutput,
  type AnalysisOutput,
  type ModelOutput,
} from "./schema.js";
import type { AnalysisUsage } from "../db/analysisRequests.js";

export interface AnalysisModelInput {
  imageBase64: string;
  mediaType: SupportedMediaType;
  policy: AgePolicy;
  depth: AnalysisDepth;
  /** Policy categories a previous attempt violated, for a corrective retry. */
  corrections?: string[];
  /** Aborted when the app disconnects, so an abandoned analysis stops billing tokens. */
  signal?: AbortSignal;
  /** Per-call timeout and SDK retries; the pipeline lowers these when a request deadline applies. */
  timeoutMs?: number;
  maxRetries?: number;
}

export interface AnalysisModelResult {
  output: AnalysisOutput;
  model: string;
  usage: AnalysisUsage;
}

/** Abstraction over the vision model so the pipeline can be tested without network calls. */
export interface AnalysisModel {
  analyze(input: AnalysisModelInput): Promise<AnalysisModelResult>;
}

/** Claude declined the request (safety classifier or model refusal). */
export class ModelRefusalError extends Error {
  constructor(
    readonly category: string | null,
    readonly usage: AnalysisUsage,
  ) {
    super(`Claude declined the analysis${category ? ` (${category})` : ""}`);
  }
}

/** Claude returned something unusable (truncated or not matching the schema). */
export class ModelOutputError extends Error {
  constructor(
    message: string,
    readonly usage: AnalysisUsage,
  ) {
    super(message);
  }
}

const ZERO_USAGE: AnalysisUsage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadInputTokens: 0,
  cacheCreationInputTokens: 0,
};

function usageOf(message: Anthropic.Beta.BetaMessage): AnalysisUsage {
  // Top-level usage covers the attempt that produced the message; iterations include any
  // declined attempt before a server-side fallback, which is still billable.
  const iterations = message.usage.iterations ?? [];
  if (iterations.length > 1) {
    return iterations.reduce<AnalysisUsage>(
      (total, entry) => ({
        inputTokens: total.inputTokens + (entry.input_tokens ?? 0),
        outputTokens: total.outputTokens + (entry.output_tokens ?? 0),
        cacheReadInputTokens: total.cacheReadInputTokens + (entry.cache_read_input_tokens ?? 0),
        cacheCreationInputTokens: total.cacheCreationInputTokens + (entry.cache_creation_input_tokens ?? 0),
      }),
      { ...ZERO_USAGE },
    );
  }
  return {
    inputTokens: message.usage.input_tokens,
    outputTokens: message.usage.output_tokens,
    cacheReadInputTokens: message.usage.cache_read_input_tokens ?? 0,
    cacheCreationInputTokens: message.usage.cache_creation_input_tokens ?? 0,
  };
}

export interface ClaudeModelOptions {
  model: string;
  timeoutMs: number;
  enableFallbacks: boolean;
}

export class ClaudeAnalysisModel implements AnalysisModel {
  constructor(
    private readonly client: Anthropic,
    private readonly options: ClaudeModelOptions,
  ) {}

  async analyze(input: AnalysisModelInput): Promise<AnalysisModelResult> {
    const schema = input.policy.isMinor ? MinorAnalysisSchema : AdultAnalysisSchema;
    const format = betaZodOutputFormat(schema);

    const message = await this.client.beta.messages.create(
      {
        model: this.options.model,
        max_tokens: 16000,
        thinking: { type: "adaptive" },
        output_config: {
          effort: input.depth === "detailed" ? "high" : "medium",
          format,
        },
        ...(this.options.enableFallbacks
          ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }
          : {}),
        system: [
          {
            type: "text",
            text: buildSystemPrompt(input.policy, input.depth),
            cache_control: { type: "ephemeral" },
          },
        ],
        messages: [
          {
            role: "user",
            content: [
              {
                type: "image",
                source: { type: "base64", media_type: input.mediaType, data: input.imageBase64 },
              },
              { type: "text", text: buildUserPrompt(input.policy, input.depth, input.corrections) },
            ],
          },
        ],
      },
      {
        timeout: input.timeoutMs ?? this.options.timeoutMs,
        maxRetries: input.maxRetries ?? 1,
        ...(input.signal ? { signal: input.signal } : {}),
      },
    );

    const usage = usageOf(message);

    // Check the stop reason before reading content: a refusal may carry partial or empty output.
    if (message.stop_reason === "refusal") {
      throw new ModelRefusalError(message.stop_details?.category ?? null, usage);
    }
    if (message.stop_reason === "max_tokens") {
      throw new ModelOutputError("Claude's response was cut off before it finished.", usage);
    }

    const text = message.content
      .filter((block): block is Anthropic.Beta.BetaTextBlock => block.type === "text")
      .map((block) => block.text)
      .join("");
    let output: AnalysisOutput;
    try {
      output = toAnalysisOutput(format.parse(text) as ModelOutput, !input.policy.isMinor);
    } catch (error) {
      throw new ModelOutputError(`Claude returned an invalid analysis: ${(error as Error).message}`, usage);
    }
    return { output, model: message.model, usage };
  }
}

export function createAnthropicClient(apiKey: string): Anthropic {
  return new Anthropic({ apiKey });
}

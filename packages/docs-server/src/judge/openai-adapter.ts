import type { JudgeAdapter, JudgeBlockInput, JudgeCheck } from "./types";

export interface OpenAIAdapterOptions {
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  packing?: "packed" | "single";
}

/**
 * Direct OpenAI Decisions/Responses adapter on gpt-6-luna.
 * Sends the block's text, JSON, and optional PNG image with structured probability output.
 * Fails open when OPENAI_API_KEY is absent or the request exceeds deadlineMs.
 */
export class OpenAIJudgeAdapter implements JudgeAdapter {
  readonly name = "openai-direct";
  readonly model: string;
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  private readonly packing: "packed" | "single";

  constructor(options: OpenAIAdapterOptions = {}) {
    this.apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
    this.model = options.model ?? "gpt-6-luna";
    this.baseUrl = (options.baseUrl ?? "https://api.openai.com/v1").replace(/\/+$/, "");
    this.packing = options.packing ?? "packed";
  }

  get available(): boolean {
    return typeof this.apiKey === "string" && this.apiKey.trim().length > 0;
  }

  async evaluate(input: {
    block: JudgeBlockInput;
    checks: readonly JudgeCheck[];
    deadlineMs: number;
  }): Promise<Map<string, number>> {
    if (!this.available || input.checks.length === 0) {
      return new Map();
    }
    if (this.packing === "single") {
      const out = new Map<string, number>();
      await Promise.all(
        input.checks.map(async (check) => {
          const map = await this.callOnce(input.block, [check], input.deadlineMs);
          const prob = map.get(check.id);
          if (prob !== undefined) out.set(check.id, prob);
        }),
      );
      return out;
    }
    return this.callOnce(input.block, input.checks, input.deadlineMs);
  }

  private async callOnce(
    block: JudgeBlockInput,
    checks: readonly JudgeCheck[],
    deadlineMs: number,
  ): Promise<Map<string, number>> {
    const content: Array<Record<string, unknown>> = [];
    const blockPayload = JSON.stringify({
      blockType: block.blockType,
      ...(block.text !== undefined ? { text: block.text } : {}),
      ...(block.json !== undefined ? { json: block.json } : {}),
    });
    content.push({ type: "input_text", text: `Block data:\n${blockPayload}` });
    if (block.imageBase64) {
      content.push({
        type: "input_image",
        image_url: `data:image/png;base64,${block.imageBase64}`,
      });
    }
    const questions = checks.map((c) => `- ${c.id}: ${c.question}`).join("\n");
    content.push({
      type: "input_text",
      text: `Answer each yes/no check with a probability from 0.0 (definitely no) to 1.0 (definitely yes). Return JSON object {"probabilities": {"<checkId>": <number>}}.\nChecks:\n${questions}`,
    });

    const response = await fetch(`${this.baseUrl}/responses`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        input: [{ role: "user", content }],
        text: { format: { type: "json_object" } },
      }),
      signal: AbortSignal.timeout(deadlineMs),
    });
    if (!response.ok) {
      throw new Error(`OpenAI judge HTTP ${response.status}`);
    }
    const body = (await response.json()) as {
      output_text?: string;
      output?: Array<{ content?: Array<{ text?: string }> }>;
    };
    const rawText =
      body.output_text ??
      body.output?.flatMap((o) => o.content ?? []).find((c) => typeof c.text === "string")?.text ??
      "{}";
    const parsed = JSON.parse(rawText) as { probabilities?: Record<string, unknown> };
    const out = new Map<string, number>();
    for (const check of checks) {
      const val = parsed.probabilities?.[check.id];
      if (typeof val === "number" && Number.isFinite(val)) {
        out.set(check.id, Math.max(0, Math.min(1, val)));
      }
    }
    return out;
  }
}

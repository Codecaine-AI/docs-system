/**
 * Test support: a stand-in for Token Gateway (an OpenAI-compatible chat endpoint) on a local port, so the
 * BAML adapters run end to end without the network.
 *
 * It is a node:http server that writes raw replies, because the repo's test preload swaps the
 * global Response for happy-dom's, which Bun.serve rejects. Under that preload the global fetch is
 * happy-dom's too, and it sends a CORS preflight first, so the server answers OPTIONS and allows
 * any origin. Under a path that starts with /down/, the model list answers 503.
 */
import { createServer, type ServerResponse } from "node:http";
import { Schema } from "effect"

export const ChatRequestBody = Schema.Struct({
  model: Schema.mutableKey(Schema.String),
  reasoning_effort: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  response_format: Schema.mutableKey(Schema.optionalKey(Schema.Struct({ type: Schema.mutableKey(Schema.String), json_schema: Schema.mutableKey(Schema.optionalKey(Schema.Struct({ name: Schema.mutableKey(Schema.String), strict: Schema.mutableKey(Schema.Boolean), schema: Schema.mutableKey(Schema.Struct({ required: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))) })) }))) }))),
  messages: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.Struct({ role: Schema.mutableKey(Schema.String), content: Schema.mutableKey(Schema.Unknown) }))))
})
export type ChatRequestBody = typeof ChatRequestBody.Type

/** What the stand-in model answers: the message content, and how the reply finished (default "stop"). */
export const ModelReply = Schema.Struct({
  content: Schema.mutableKey(Schema.String),
  finishReason: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type ModelReply = typeof ModelReply.Type

export interface FakeModelServer {
  /** Such as http://127.0.0.1:50123. The chat API lives under /v1. */
  baseUrl: string;
  /** Paths of every model-list probe. */
  probes: string[];
  /** Every chat request body, in arrival order. */
  requests: ChatRequestBody[];
  /** The stand-in model. A test can replace it. */
  answer: (body: ChatRequestBody) => ModelReply;
  close(): void;
}

export const USAGE = { prompt_tokens: 812, completion_tokens: 37, total_tokens: 849 };

// TODO(port:A-FN): startFakeModelServer: convertible: no await or throw in try, no runner in reach, no returned Promise
export async function startFakeModelServer(answer: FakeModelServer["answer"]): Promise<FakeModelServer> {
  const state: Omit<FakeModelServer, "baseUrl" | "close"> = { probes: [], requests: [], answer };
  // TODO(port:A-CALLBACK): createServer callback: it uses `for await`
  const server = createServer(async (request, response) => {
    const path = request.url ?? "";
    if (request.method === "OPTIONS") return reply(response, 204);
    // Like the gateway, every other request needs a bearer key.
    if (!/^Bearer \S/.test(request.headers.authorization ?? "")) return reply(response, 401, { error: "missing key" });
    if (path.endsWith("/models")) {
      state.probes.push(path);
      return path.startsWith("/down/") ? reply(response, 503, { error: "down" }) : reply(response, 200, { object: "list", data: [] });
    }
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw) as ChatRequestBody;
    state.requests.push(body);
    const { content, finishReason = "stop" } = state.answer(body);
    reply(response, 200, {
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 0,
      model: body.model,
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: finishReason }],
      usage: USAGE,
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  return Object.assign(state, { baseUrl, close: () => server.close() });
}

/** The text of a chat message, whether its content is a string or a list of parts. */
export function messageText(content: unknown): string {
  return typeof content === "string" ? content : (content as { text: string }[]).map((part) => part.text).join("");
}

function reply(response: ServerResponse, status: number, value?: unknown): void {
  const body = value === undefined ? "" : JSON.stringify(value);
  response.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(body),
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "*",
  });
  response.end(body);
}

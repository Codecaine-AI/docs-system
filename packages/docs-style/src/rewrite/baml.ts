/**
 * The Tier 3 Rewriter on BAML (baml_src/rewrite.baml). Fast is GPT-6 Luna and strong is
 * GPT-6.1 Sol. Both run through Token Gateway when it answers, else through OpenRouter when an
 * OpenRouter key exists (see runtime.ts).
 */
import type { ClientRegistry } from "@boundaryml/baml";
import type { RewriteRequest, RewriteResponse, RewriteStrength, Rewriter } from "../types";
import { checkAnswerEffect } from "./answer";
import { promptArgs } from "./prompt-args";
import { chooseEndpoint, FINISHED_ONLY, loadBaml, OPENROUTER_HEADERS, RETRY_POLICY, tokenCounts, type Endpoint, type RouteOptions } from "./runtime";
import { Data, Effect, Schema } from "effect";

const Client = Schema.Struct({
  model: Schema.mutableKey(Schema.String),
  options: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown)))
})
type Client = typeof Client.Type

// Port note (S-STRUCT): Route stays a TypeScript type: it uses `Endpoint["name"]`, which has no exact Schema.
interface Route {
  name: Endpoint["name"];
  clients: Record<RewriteStrength, Client>;
}

/** A model call that did not return an answer: the route, the network, or BAML failed. */
export class RewriteCallFailed extends Data.TaggedError("RewriteCallFailed")<{ readonly message: string; readonly cause: unknown }> {}

export function createBamlRewriter(options: RouteOptions = {}): Rewriter {
  let route: Promise<Route> | undefined;
  const registries = new Map<RewriteStrength, ClientRegistry>();

  const rewrite = Effect.fn("BamlRewriter.rewrite")(function* (request: RewriteRequest, strength: RewriteStrength) {
    // One probe per rewriter. A failed route stays failed, so every call fails fast with one reason.
    const pending = (route ??= chooseEndpoint(options, "rewrite").then(rewriteRoute));
    const { name, clients } = yield* Effect.tryPromise({ try: () => pending, catch: (cause) => callFailed(cause) });
    const client = clients[strength];
    const { b, ClientRegistry: Registry, Collector } = yield* Effect.tryPromise({ try: loadBaml, catch: (cause) => callFailed(cause) });
    let registry = registries.get(strength);
    if (!registry) {
      registry = new Registry();
      registry.addLlmClient("RewriteRuntime", "openai-generic", client.options, RETRY_POLICY);
      registry.setPrimary("RewriteRuntime");
      registries.set(strength, registry);
    }

    const args = promptArgs(request);
    const collector = new Collector("docs-style-rewrite");
    const started = performance.now();
    const clientRegistry = registry;
    const result = yield* Effect.tryPromise({
      try: () =>
        b.RewriteBlock(args.blockType, args.markdown, args.findings, args.flaggedSentences, args.nearby, args.tokens, args.allowList, {
          clientRegistry,
          collector,
        }),
      catch: (cause) => callFailed(cause, `Rewrite on ${client.model} through ${name} failed: `),
    });
    const markdown = result.markdown;
    yield* checkAnswerEffect(request, markdown, client.model);
    const response: RewriteResponse = {
      markdown,
      model: client.model,
      ms: Math.round(performance.now() - started),
      ...tokenCounts(collector.usage),
    };
    return response;
  });

  // Stays a Promise method: it implements the Rewriter seam that the sweep awaits.
  return {
    rewrite: (request, strength) => Effect.runPromise(rewrite(request, strength)),
  };
}

/** The route error as it was, or a call error that names the model and the route. */
function callFailed(cause: unknown, prefix = ""): RewriteCallFailed {
  const reason = cause instanceof Error ? cause.message : String(cause);
  return new RewriteCallFailed({ message: `${prefix}${reason}`, cause });
}

/**
 * Luna for fast and Sol for strong. The gateway route sets only the reasoning effort, no
 * temperature. OpenAI honours temperature only with effort "none" (the OpenRouter route is
 * unverified: no key existed on the build machine).
 */
function rewriteRoute(endpoint: Endpoint): Route {
  const gw = endpoint.name === "token-gateway";
  const client = (model: string, effort: string, requestTimeoutMs: number): Client => ({
    model: gw ? model : `openai/${model}`,
    options: {
      base_url: endpoint.baseUrl,
      api_key: endpoint.apiKey,
      model: gw ? model : `openai/${model}`,
      ...(gw ? { reasoning_effort: effort } : { reasoning: { effort }, headers: OPENROUTER_HEADERS }),
      ...(!gw && effort === "none" ? { temperature: 0.2 } : {}),
      response_format: { type: "json_object" },
      http: { connect_timeout_ms: 3000, request_timeout_ms: requestTimeoutMs },
      ...FINISHED_ONLY,
    },
  });
  return {
    name: endpoint.name,
    clients: { fast: client("gpt-6-luna", gw ? "low" : "none", 30_000), strong: client("gpt-6.1-sol", "low", 60_000) },
  };
}

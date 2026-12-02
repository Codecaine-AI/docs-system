/**
 * The Jev judge: TypeSafe System One (model jev-1.13.0) answers each yes/no question with
 * P(true), one question per request.
 *
 * This client mirrors packages/docs-mcp/src/jev-engine.ts: the same request format, bearer key,
 * model override, and in-memory cache. It differs in three ways, because a sweep asks thousands
 * of questions and one lost answer must not end Tier 2: there is no cap on requests per call, a
 * transient failure is retried twice instead of once, and a request that still fails drops only
 * its own answer. Consolidate the two clients when the STE rules join docs_check.
 */
import { Config, ConfigProvider, Data, Effect, Option, Redacted, Result, Schema } from "effect";
import { codecaineEnvEffect, codecaineSecretEffect, withProcessEnv } from "../rewrite/env";
import { JudgeUnavailable, type Judge, type JudgeQuestion } from "../types";

const JEV_ENDPOINT = "https://api.typesafe.ai/v1/systemone";
const JEV_MODEL = "jev-1.13.0";
/** TypeSafe rate limits start near 8 concurrent requests. */
const JEV_CONCURRENCY = 6;
const JEV_TIMEOUT_MS = 15_000;
/** Retries after a transient failure: a 429, a 5xx, a timeout, or a network error. */
const RETRIES = 2;
/** The first backoff. Each retry doubles it, with jitter, unless the response names a retry-after. */
const BACKOFF_MS = 500;
const RETRY_PAUSE_MAX_MS = 10_000;
/** About the questions of two full corpus sweeps. Past this, the oldest answers go first. */
const CACHE_LIMIT = 20_000;

// Port note (S-STRUCT): JevJudgeOptions stays a TypeScript type: it uses `typeof fetch`, which has no exact Schema.
export interface JevJudgeOptions {
  /** Defaults to TYPESAFE_API_KEY, read at ask time from the process, else ~/.config/codecaine/env. */
  apiKey?: string;
  /** Defaults to CODECAINE_DOCS_JUDGMENT_MODEL, else jev-1.13.0. */
  model?: string;
  endpoint?: string;
  /** Requests in flight at once. Default 6. */
  concurrency?: number;
  /** Deadline for each request attempt, in milliseconds. Default 15 s. */
  timeoutMs?: number;
  fetch?: typeof fetch;
  /** Where the env vars above come from. Default: the process env and the shared env file, read at ask time. */
  configProvider?: ConfigProvider.ConfigProvider;
}

/** A failure worth another try. `pauseMs` is the server's retry-after, when it sent one. */
class TransientFailure extends Data.TaggedError("JevTransientFailure")<{ readonly message: string; readonly pauseMs?: number | undefined }> {}

/** A request that another try cannot fix: a 4xx other than 429, or a reply with no noul answer. */
class JevRequestFailed extends Data.TaggedError("JevRequestFailed")<{ readonly message: string }> {}

/** The one answer of a noul request. */
const NoulReply = Schema.Struct({ answers: Schema.Struct({ q: Schema.Struct({ type: Schema.Literal("noul"), noul: Schema.Number }) }) });
const decodeNoulReply = Schema.decodeUnknownOption(NoulReply);

/** The retry-after header in milliseconds, capped. Undefined when absent or not a number of seconds. */
function retryAfter(response: Response): number | undefined {
  const seconds = Number(response.headers.get("retry-after") ?? NaN);
  return Number.isFinite(seconds) && seconds >= 0 ? Math.min(seconds * 1000, RETRY_PAUSE_MAX_MS) : undefined;
}

/** Exponential backoff with jitter, so the requests of one failed burst do not retry in step. */
const backoff = (attempt: number) => BACKOFF_MS * 2 ** attempt * (0.5 + Math.random() / 2);
const clamp = (n: number) => Math.min(1, Math.max(0, n));

/**
 * A Judge over the TypeSafe System One HTTP API. Each question goes in its own request with its
 * own state: one question per request scored best on real pages (see jev-engine.ts). Answers are
 * cached in memory by (model, question, state), so a second sweep does not ask again.
 *
 * A request that fails with a 429, a 5xx, a timeout, or a network error is retried twice. A
 * request that still fails, or fails with another status, leaves only its own keys out of the
 * result, and callers treat a missing answer as "not judged". ask() throws JudgeUnavailable only
 * when no key is set or when every request of the call fails. Under `bun test` the live endpoint
 * is off unless a fetch is injected, so a test suite never reaches the network by accident.
 */
export function createJevJudge(options: JevJudgeOptions = {}): Judge {
  const doFetch = options.fetch ?? fetch;
  const provideEnv = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    options.configProvider ? Effect.provideService(effect, ConfigProvider.ConfigProvider, options.configProvider) : withProcessEnv(effect);
  const model = options.model ?? Effect.runSync(provideEnv(codecaineEnvEffect("CODECAINE_DOCS_JUDGMENT_MODEL"))) ?? JEV_MODEL;
  const endpoint = options.endpoint ?? JEV_ENDPOINT;
  const concurrency = Math.max(1, options.concurrency ?? JEV_CONCURRENCY);
  const timeoutMs = options.timeoutMs ?? JEV_TIMEOUT_MS;
  const cache = new Map<string, number>();
  const remember = (key: string, p: number) => {
    cache.set(key, p);
    if (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value!);
  };

  /** One POST. Succeeds with P(true). Fails with TransientFailure when another try could succeed. */
  const post = Effect.fn("JevJudge.post")(function* (key: Redacted.Redacted<string>, question: JudgeQuestion) {
    const signal = AbortSignal.timeout(timeoutMs);
    const timedOut = () => new TransientFailure({ message: `Jev did not answer within ${timeoutMs} ms.` });
    const response = yield* Effect.tryPromise({
      try: () =>
        doFetch(endpoint, {
          method: "POST",
          signal,
          headers: { "content-type": "application/json", authorization: `Bearer ${Redacted.value(key)}` },
          body: JSON.stringify({
            model,
            state: question.state,
            questions: { q: { type: "noul", instructions: question.question } },
          }),
        }),
      catch: (error) =>
        signal.aborted ? timedOut() : new TransientFailure({ message: `Jev request failed: ${error instanceof Error ? error.message : String(error)}` }),
    });
    // Read the body even on an error status, so the connection is released.
    const payload = yield* Effect.tryPromise((): Promise<unknown> => response.json()).pipe(Effect.orElseSucceed(() => undefined));
    if (signal.aborted) return yield* timedOut();
    if (response.status === 429 || response.status >= 500) {
      return yield* new TransientFailure({ message: `Jev returned HTTP ${response.status}.`, pauseMs: retryAfter(response) });
    }
    if (!response.ok) return yield* new JevRequestFailed({ message: `Jev returned HTTP ${response.status}.` });
    const reply = decodeNoulReply(payload);
    if (Option.isNone(reply)) return yield* new JevRequestFailed({ message: "Jev returned no noul answer." });
    return clamp(reply.value.answers.q.noul);
  });

  /** post(), retried twice on a transient failure, after the server's retry-after or a backoff. */
  const askOne = Effect.fn("JevJudge.askOne")(function* (key: Redacted.Redacted<string>, question: JudgeQuestion) {
    for (let attempt = 0; ; attempt++) {
      const result = yield* Effect.result(post(key, question));
      if (Result.isSuccess(result)) return result.success;
      const error = result.failure;
      if (error._tag !== "JevTransientFailure" || attempt >= RETRIES) return yield* error;
      yield* Effect.sleep(error.pauseMs ?? backoff(attempt));
    }
  });

  const ask = Effect.fn("JevJudge.ask")(function* (questions: readonly JudgeQuestion[]) {
    const answers = new Map<string, number>();
    // Identical (question, state) pairs share one request.
    const pending = new Map<string, JudgeQuestion[]>();
    for (const question of questions) {
      const cacheKey = `${model}\u0000${question.question}\u0000${JSON.stringify(question.state)}`;
      const hit = cache.get(cacheKey);
      const group = pending.get(cacheKey);
      if (hit !== undefined) answers.set(question.key, hit);
      else if (group) group.push(question);
      else pending.set(cacheKey, [question]);
    }
    if (!pending.size) return answers;
    // The test guard reads the real process env, never an injected provider.
    const nodeEnv = yield* withProcessEnv(Config.String("NODE_ENV").pipe(Config.option));
    if (Option.getOrUndefined(nodeEnv) === "test" && !options.fetch) {
      return yield* new JudgeUnavailable({ message: "Jev is off under bun test. Inject a fetch." });
    }
    const key = options.apiKey === undefined ? yield* provideEnv(codecaineSecretEffect("TYPESAFE_API_KEY")) : Redacted.make(options.apiKey);
    if (!key || !Redacted.value(key)) return yield* new JudgeUnavailable({ message: "TYPESAFE_API_KEY is not set." });

    const groups = [...pending];
    // Run at most `concurrency` requests at once. A failed request drops only its own answers.
    const settled = yield* Effect.forEach(
      groups,
      ([cacheKey, group]) =>
        Effect.result(
          askOne(key, group[0]!).pipe(
            Effect.tap((p) =>
              Effect.sync(() => {
                remember(cacheKey, p);
                for (const question of group) answers.set(question.key, p);
              }),
            ),
          ),
        ),
      { concurrency },
    );
    const failed = settled.filter(Result.isFailure);
    const first = failed[0];
    if (first && failed.length === groups.length) {
      return yield* new JudgeUnavailable({ message: `Jev answered none of ${groups.length} questions. ${first.failure.message}` });
    }
    return answers;
  });

  // Stays a Promise method: it implements the Judge seam that the sweep awaits.
  return { ask: (questions) => Effect.runPromise(ask(questions)) };
}

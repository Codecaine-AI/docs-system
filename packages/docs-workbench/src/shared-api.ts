import { Config, ConfigProvider, Data, Effect, Option, Schema } from "effect"

/** Server-side connection to the shared Docs authority. Never sent to the SPA. */
export const SharedDocsApiOptions = Schema.Struct({
  url: Schema.mutableKey(Schema.String),
  projectId: Schema.mutableKey(Schema.String),
  token: Schema.mutableKey(Schema.String),
  /** Explicit loopback dev UI origins when Vite proxies through another port. */
  allowedBrowserOrigins: Schema.mutableKey(Schema.optionalKey(Schema.mutable(Schema.Array(Schema.String))))
})
export type SharedDocsApiOptions = typeof SharedDocsApiOptions.Type

/**
 * The shared Docs API settings are incomplete or unsafe. The message names the fix.
 * @public It is in the error type of runServeEffect (run-serve.ts), so the declaration output must name it.
 */
export class SharedDocsApiConfigError extends Data.TaggedError("SharedDocsApiConfigError")<{
  readonly message: string;
}> {}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const sharedDocsApiConfig = Config.all({
  url: Config.option(Config.String("DOCS_SHARED_API_URL")),
  projectId: Config.option(Config.String("DOCS_SHARED_PROJECT_ID")),
  token: Config.option(Config.String("DOCS_SHARED_API_TOKEN")),
});

/** Reads DOCS_SHARED_API_URL, DOCS_SHARED_PROJECT_ID and DOCS_SHARED_API_TOKEN from the ConfigProvider. */
export const sharedDocsApiFromConfig = Effect.gen(function* () {
  const config = yield* sharedDocsApiConfig;
  const url = Option.getOrUndefined(config.url);
  const projectId = Option.getOrUndefined(config.projectId);
  const token = Option.getOrUndefined(config.token);
  if (!url && !projectId && !token) return undefined;
  if (!url || !projectId || !token) {
    return yield* new SharedDocsApiConfigError({
      message: "Shared Docs API requires DOCS_SHARED_API_URL, DOCS_SHARED_PROJECT_ID, and DOCS_SHARED_API_TOKEN together.",
    });
  }
  const options: SharedDocsApiOptions = { url, projectId, token };
  return options;
});

/** Sync facade: reads the process environment, or `env` when given. */
export function sharedDocsApiFromEnvironment(
  env?: Record<string, string | undefined>,
): SharedDocsApiOptions | undefined {
  return Effect.runSync(
    env === undefined
      ? sharedDocsApiFromConfig
      : sharedDocsApiFromConfig.pipe(Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord(env))),
  );
}

/** Checks the authority URL, credentials and browser origins before any request is proxied. */
const validateSharedDocsApiOptions = Effect.fn("validateSharedDocsApiOptions")(function* (options: SharedDocsApiOptions) {
  const base = new URL(options.url);
  if (
    base.protocol !== "http:" || !LOOPBACK_HOSTS.has(base.hostname) ||
    base.username || base.password || base.search || base.hash || base.pathname !== "/"
  ) {
    return yield* new SharedDocsApiConfigError({ message: "Shared Docs API URL must be a loopback HTTP origin." });
  }
  if (!options.projectId.trim() || !options.token.trim()) {
    return yield* new SharedDocsApiConfigError({ message: "Shared Docs API requires a project ID and token." });
  }
  const allowedOrigins = new Set(options.allowedBrowserOrigins ?? []);
  for (const origin of allowedOrigins) {
    const url = new URL(origin);
    if (url.protocol !== "http:" || !LOOPBACK_HOSTS.has(url.hostname) || url.origin !== origin) {
      return yield* new SharedDocsApiConfigError({ message: "Shared Docs browser origins must be loopback HTTP origins." });
    }
  }
  return { base, allowedOrigins };
});

export function createSharedDocsApiProxy(options: SharedDocsApiOptions) {
  const { base, allowedOrigins } = Effect.runSync(validateSharedDocsApiOptions(options));

  // Stays async: a per-request fetch handler; it turns its own upstream failure into a 502.
  return async (request: Request): Promise<Response> => {
    const incoming = new URL(request.url);
    // This proxy adds credentials. Refuse foreign browser origins so an
    // unrelated website cannot use it to edit the local documentation.
    const origin = request.headers.get("origin");
    if (!LOOPBACK_HOSTS.has(incoming.hostname) || (origin && origin !== incoming.origin && !allowedOrigins.has(origin))) {
      return Response.json({ detail: "Shared Docs API accepts same-origin local requests only." }, { status: 403 });
    }
    const target = new URL(`/projects/${encodeURIComponent(options.projectId)}${incoming.pathname}${incoming.search}`, base);
    const headers = new Headers(request.headers);
    for (const name of ["host", "origin", "referer", "content-length", "connection", "cookie"]) {
      headers.delete(name);
    }
    headers.set("authorization", `Bearer ${options.token}`);
    try {
      // Returning the upstream response preserves binary assets and SSE.
      return await fetch(target, {
        method: request.method,
        headers,
        body: request.method === "GET" || request.method === "HEAD" ? null : request.body,
        signal: request.signal,
        redirect: "error",
      });
    } catch {
      return Response.json({ detail: "Shared Docs service is unavailable. Relaunch through the Codecaine UI command." }, { status: 502 });
    }
  };
}

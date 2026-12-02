/**
 * Data layer for the standalone docs workbench, with two build-time variants:
 *
 *  - serve mode (IS_STATIC === false): the full read+write `/api/*` surface
 *    of @codecaine-ai/docs-server (ops with hash preconditions, annotations,
 *    draft locks, undo, SSE change events).
 *  - static/export mode (IS_STATIC === true): fetches the pregenerated JSON
 *    the exporter emitted under `data/` (tree.json, per-bundle snapshots,
 *    copied asset/canvas files, backlinks.json). No write routes exist in an
 *    export — every mutation helper throws, and the UI hides all
 *    edit/annotate affordances (see App/DocPage).
 *
 * ALL paths are RELATIVE (no leading slash) so the built site works from any
 * static host and from a subpath — combined with `base: "./"` in the vite
 * config and hash-based navigation.
 */
import { Data, Effect } from "effect";

/**
 * Build-time static flag. `__DOCS_STATIC__` is a vite `define`; the `typeof`
 * guard keeps this module loadable under plain bun (tests, smoke scripts)
 * where no define ran — those environments are always "serve" mode.
 */
export const IS_STATIC: boolean =
  typeof __DOCS_STATIC__ !== "undefined" ? __DOCS_STATIC__ : false;

/** Error carrying the HTTP status + parsed body, so callers can branch on 409/423/404. */
export class ApiError extends Data.TaggedError("ApiError")<{
  readonly message: string;
  readonly status: number;
  readonly payload: Record<string, unknown> | null;
}> {
  constructor(message: string, status: number, payload: Record<string, unknown> | null = null) {
    super({ message, status, payload });
  }
}

/** The request never got an HTTP answer, or its body was not JSON. The message is the platform's. */
export class ApiRequestError extends Data.TaggedError("ApiRequestError")<{
  readonly message: string;
  readonly cause: unknown;
}> {}

const request = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new ApiRequestError({ message: cause instanceof Error ? cause.message : String(cause), cause }),
  });

/** The JSON error body of a failed response, or null when it has none. */
const parseErrorPayload = (response: Response) =>
  request(() => response.json() as Promise<Record<string, unknown>>).pipe(Effect.orElseSucceed(() => null));

/** Fetches JSON; a non-2xx answer fails with ApiError carrying the server's `detail`. */
export const fetchJsonEffect = <T>(url: string, init?: RequestInit): Effect.Effect<T, ApiError | ApiRequestError> =>
  Effect.gen(function* () {
    const response = yield* request(() => fetch(url, init));
    if (!response.ok) {
      const payload = yield* parseErrorPayload(response);
      const detail =
        payload && typeof payload.detail === "string" ? payload.detail : `${response.status}`;
      return yield* new ApiError(detail, response.status, payload);
    }
    return yield* request(() => response.json() as Promise<T>);
  });

/** Promise facade of fetchJsonEffect for the React app; rejects with ApiError. */
export function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  return Effect.runPromise(fetchJsonEffect<T>(url, init));
}

export const postJsonEffect = <T>(url: string, body: unknown) =>
  fetchJsonEffect<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

export function postJson<T>(url: string, body: unknown): Promise<T> {
  return Effect.runPromise(postJsonEffect<T>(url, body));
}

/** Fails with ApiError 405 in a static export, which has no write routes. */
export const assertWritableEffect = (operation: string): Effect.Effect<void, ApiError> =>
  IS_STATIC
    ? Effect.fail(new ApiError(`${operation} is unavailable in a static docs export.`, 405))
    : Effect.void;

/** Sync facade of assertWritableEffect; throws ApiError 405 in a static export. */
export function assertWritable(operation: string): void {
  Effect.runSync(assertWritableEffect(operation));
}

/** Encodes a docs-root-relative path for use as URL path segments. */
export function encodePathSegments(path: string): string {
  return path.split("/").map(encodeURIComponent).join("/");
}

/**
 * Draft locks and mutations key on the bare docs-root-relative bundle path;
 * strip a `docs/`-prefixed document_path defensively so both shapes work.
 */
export function bundlePathOf(path: string): string {
  return path.replace(/^docs\//i, "");
}


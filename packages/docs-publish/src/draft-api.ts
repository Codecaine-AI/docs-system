import { Data, Effect } from 'effect';
import type { AcquireDraftLockResult, DocsTreeNode, DraftLockKind } from '../../docs-viewer/src/client';
import type { DocDocument } from '../../docs-model/src/doc-schema';
import type { DocOp } from '../../docs-model/src/doc-ops';

/** The Docs `/api` answered with an error status. `message` is its `detail`, or `HTTP <status>`. */
export class HttpError extends Data.TaggedError('HttpError')<{
  readonly message: string;
  readonly status: number;
  readonly payload: Record<string, unknown> | null;
}> {}

/** The request did not complete, or its body was not JSON. `message` is the cause's. */
export class RequestFailed extends Data.TaggedError('RequestFailed')<{ readonly message: string; readonly cause: unknown }> {}

export type DraftApiError = HttpError | RequestFailed;

export type Bundle = { doc: DocDocument; doc_hash: string; document_path?: string };
export type OpsResult = { doc: DocDocument; hash: string; patch_id: string; normalization?: { ops: DocOp[]; message: string } };

const SESSION_KEY = 'codecaine-docs-draft-session-id';
let fallbackSessionId: string | null = null;
/** One id per tab, shared by draft locks and ops so the server's lock guard admits our own writes. */
function tabSessionId(): string {
  try {
    const existing = window.sessionStorage.getItem(SESSION_KEY);
    if (existing) return existing;
    const fresh = crypto.randomUUID();
    window.sessionStorage.setItem(SESSION_KEY, fresh);
    return fresh;
  } catch {
    return (fallbackSessionId ??= crypto.randomUUID());
  }
}

const requestFailed = (cause: unknown) => new RequestFailed({ message: cause instanceof Error ? cause.message : String(cause), cause });
const json = (response: Response) => Effect.tryPromise({ try: (): Promise<unknown> => response.json(), catch: requestFailed });

/**
 * The draft editor's transport: the routes of one project's Docs `/api`,
 * through a same-origin proxy at `base` (a trailing slash is dropped). Each
 * route is an Effect that fails with a DraftApiError.
 */
export const makeDraftApi = (base: string) => {
  const root = base.replace(/\/+$/, '');
  const url = (route: string) => `${root}/${route}`;
  const request = <T>(route: string, init?: RequestInit): Effect.Effect<T, DraftApiError> =>
    Effect.tryPromise({ try: () => fetch(url(route), init), catch: requestFailed }).pipe(
      Effect.flatMap((response): Effect.Effect<unknown, DraftApiError> => response.ok
        ? json(response)
        : json(response).pipe(
          // A non-JSON error body still fails with the status.
          Effect.orElseSucceed(() => null),
          Effect.flatMap((body) => {
            const payload = typeof body === 'object' && body !== null ? body as Record<string, unknown> : null;
            return Effect.fail(new HttpError({ message: typeof payload?.detail === 'string' ? payload.detail : `HTTP ${response.status}`, status: response.status, payload }));
          }),
        )),
      Effect.map((body) => body as T),
    );
  const post = <T>(route: string, body: unknown) => request<T>(route, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const lock = (endpoint: 'acquire' | 'heartbeat', path: string, kind: DraftLockKind): Effect.Effect<AcquireDraftLockResult, DraftApiError> =>
    Effect.tryPromise({
      try: () => fetch(url(`draft-lock/${endpoint}`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path, kind, sessionId: tabSessionId() }) }),
      catch: requestFailed,
    }).pipe(
      Effect.flatMap((response) => json(response).pipe(Effect.flatMap((body) => {
        const payload = body as AcquireDraftLockResult & { detail?: string };
        // 423 (held by another session) is a normal lock result, not a failure.
        return !response.ok && response.status !== 423
          ? Effect.fail(new HttpError({ message: payload.detail ?? `HTTP ${response.status}`, status: response.status, payload: null }))
          : Effect.succeed(payload);
      }))),
    );
  return {
    url,
    bundle: (path: string) => request<Bundle>(`bundle?path=${encodeURIComponent(path)}`),
    tree: (signal?: AbortSignal) => request<{ tree: DocsTreeNode[] }>('tree', signal ? { signal } : undefined),
    canvas: (src: string) => request<{ canvas: unknown }>(`canvas?src=${encodeURIComponent(src)}`),
    sequence: (src: string) => request<{ sequence: unknown }>(`sequence?src=${encodeURIComponent(src)}`),
    ops: (path: string, ops: DocOp[], expectedHash: string) =>
      post<OpsResult>('ops', { path, ops, expected_hash: expectedHash, session_id: tabSessionId() }),
    uploadVideo: (path: string, file: File) => {
      const form = new FormData();
      form.append('file', file);
      form.append('bundlePath', path);
      return request<{ src: string }>('assets/video', { method: 'POST', body: form });
    },
    acquire: (path: string, kind: DraftLockKind) => lock('acquire', path, kind),
    heartbeat: (path: string, kind: DraftLockKind) => lock('heartbeat', path, kind),
    release: (path: string, kind: DraftLockKind) => post<unknown>('draft-lock/release', { path, kind, sessionId: tabSessionId() }).pipe(Effect.asVoid),
  };
};

export type DraftApi = ReturnType<typeof makeDraftApi>;

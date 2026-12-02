import type { DraftLockKind, AcquireDraftLockResult } from "@codecaine-ai/docs-viewer/client";
import { Effect } from "effect";
import { ApiError, ApiRequestError, postJson, assertWritable, bundlePathOf } from "./http";

// ---------------------------------------------------------------------------
// Draft locks (serve only)
// ---------------------------------------------------------------------------

const draftLockCallEffect = Effect.fn("draftLockCall")(function* (
  endpoint: "acquire" | "heartbeat",
  path: string,
  kind: DraftLockKind,
  sessionId: string,
) {
  const call = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: (cause) => new ApiRequestError({ message: cause instanceof Error ? cause.message : String(cause), cause }),
    });
  const response = yield* call(() => fetch(`api/draft-lock/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: bundlePathOf(path), kind, sessionId }),
  }));
  // 423 (held-by-other) is a NORMAL result for this contract, not an error.
  const payload = yield* call(() => response.json() as Promise<AcquireDraftLockResult & { detail?: string }>);
  if (!response.ok && response.status !== 423) {
    return yield* new ApiError(payload.detail ?? `${response.status}`, response.status);
  }
  const result: AcquireDraftLockResult = payload;
  return result;
});

function draftLockCall(
  endpoint: "acquire" | "heartbeat",
  path: string,
  kind: DraftLockKind,
  sessionId: string,
): Promise<AcquireDraftLockResult> {
  return Effect.runPromise(draftLockCallEffect(endpoint, path, kind, sessionId));
}

export function acquireDraftLock(
  path: string,
  kind: DraftLockKind,
  sessionId: string,
): Promise<AcquireDraftLockResult> {
  assertWritable("Draft locking");
  return draftLockCall("acquire", path, kind, sessionId);
}

export function heartbeatDraftLock(
  path: string,
  kind: DraftLockKind,
  sessionId: string,
): Promise<AcquireDraftLockResult> {
  assertWritable("Draft locking");
  return draftLockCall("heartbeat", path, kind, sessionId);
}

// Stays async: a thin Promise wrapper; postJson owns the Effect port and the ApiError.
export async function releaseDraftLock(
  path: string,
  kind: DraftLockKind,
  sessionId: string,
): Promise<void> {
  assertWritable("Draft locking");
  await postJson(`api/draft-lock/release`, { path: bundlePathOf(path), kind, sessionId });
}


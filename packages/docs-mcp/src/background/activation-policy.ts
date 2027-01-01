import { copyFile, stat, truncate } from 'node:fs/promises';
import { Schema } from 'effect';

/** Delay before the next refused attempt: 1 s, 2 s, 4 s … capped at 60 s. */
export const backoffMs = (attempt: number) => Math.min(1000 * 2 ** attempt, 60_000);

const counts = { tasks: Schema.Natural, drafts: Schema.Natural };
export const hasAuthoringCounts = Schema.is(Schema.Struct(counts));
/** Only explicit zeroes prove that the runtime holds no task or draft lease. */
export const canActivate = (health: unknown) => hasAuthoringCounts(health) && health.tasks === 0 && health.drafts === 0;

const isRuntimeHealth = Schema.is(Schema.Struct({
  service: Schema.Literal('codecaine-docs-runtime'), build: Schema.String, ...counts,
  newestTaskUseMs: Schema.optionalKey(Schema.Unknown),
  patches: Schema.optionalKey(Schema.Unknown),
  textMeasure: Schema.optionalKey(Schema.Unknown),
}));

/** Startup, both replacement paths and authenticated status must trust the same evidence. */
export async function readRuntimeHealth(response: Response, build: string) {
  if (!response.ok) throw new Error(`Runtime health returned HTTP ${response.status}`);
  const health: unknown = await response.json();
  if (!isRuntimeHealth(health) || health.build !== build) throw new Error('Invalid runtime health or build');
  return health;
}

/** Never attach counts from an unavailable or superseded runtime to the current build. */
export function authenticatedHealth(status: { build?: string | undefined }, activeRequests: number, health: Awaited<ReturnType<typeof readRuntimeHealth>> | undefined) {
  if (!health || health.build !== status.build) {
    return Response.json({ ...status, ready: false, tasks: null, drafts: null, activeRequests }, { status: 503 });
  }
  return Response.json({
    ...status, tasks: health.tasks, drafts: health.drafts, activeRequests,
    newestTaskUseMs: health.newestTaskUseMs ?? null, patches: health.patches ?? null, textMeasure: health.textMeasure,
  });
}

/** Exponential backoff for refused attempts. `due()` is checked by the 1 s maintenance tick. */
export function createBackoff(now: () => number = Date.now) {
  let attempt = 0;
  let nextAt = 0;
  return {
    due: () => now() >= nextAt,
    refuse: () => { nextAt = now() + backoffMs(attempt); attempt++; },
    reset: () => { attempt = 0; nextAt = 0; },
  };
}

/** Logs a miss once per key, and once more when that key recovers. */
export function createLogOnce(log: (message: string) => void = message => console.error(message)) {
  const seen = new Set<string>();
  return {
    miss: (key: string, message: string) => { if (!seen.has(key)) { seen.add(key); log(message); } },
    hit: (key: string, message: string) => { if (seen.delete(key)) log(message); },
  };
}

/** Logs a state line only when it differs from the last one reported; `reset()` starts over (new candidate). */
export function createStateLog(log: (message: string) => void = message => console.error(message)) {
  let last: string | undefined;
  return {
    report: (message: string) => { if (message !== last) { last = message; log(message); } },
    reset: () => { last = undefined; },
  };
}

/**
 * Rotates a log that a writer holds open with O_APPEND (launchd's StandardOutPath):
 * copy it to `<path>.1`, then truncate in place. The writer's next append lands at offset 0.
 * Returns true when the file was rotated. It stays async: the supervisor's log timer awaits it and logs its failure.
 */
export async function rotateLog(path: string, maxBytes = 5 * 1024 * 1024): Promise<boolean> {
  let size: number;
  try { size = (await stat(path)).size; } catch { return false; }
  if (size <= maxBytes) return false;
  await copyFile(path, `${path}.1`);
  await truncate(path, 0);
  return true;
}

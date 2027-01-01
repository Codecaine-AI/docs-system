import { lstat, realpath, stat } from 'node:fs/promises';
import { Data, Effect, Schema } from 'effect';
import { canActivate, createLogOnce, hasAuthoringCounts } from './activation-policy';

/** An activation step failed: a runtime fetch, the swap, or a workspace the candidate could not rediscover. */
export class ActivationFailed extends Data.TaggedError('ActivationFailed')<{ readonly message: string }> {}
const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new ActivationFailed({ message: cause instanceof Error ? cause.message : String(cause) }) });

/** Live supervisor state, read through getters so every guard sees the current value. */
export interface ActivationGuards<R> {
  candidate(): R | undefined;
  active(): R | undefined;
  activeRequests(): number;
  requestRevision(): number;
  registryRevision(): number;
  closing(): boolean;
}

/** Capture before the first await. Even a request that finishes during a fetch invalidates the check. */
export function activationWindow<R>(guards: ActivationGuards<R>) {
  const active = guards.active();
  const candidate = guards.candidate();
  const requests = guards.requestRevision();
  const registry = guards.registryRevision();
  if (active === undefined || guards.closing() || guards.activeRequests() !== 0) return;
  return {
    active, candidate,
    unchanged: () => !guards.closing() && guards.activeRequests() === 0 &&
      guards.requestRevision() === requests && guards.registryRevision() === registry &&
      guards.active() === active && guards.candidate() === candidate,
  };
}

/** null means an absent registry entry. A broken link, inaccessible mount or
 * non-directory is unknown (undefined) and must still block replacement. */
export async function workspacePath(path: string) {
  try { await lstat(path); } catch (error) {
    return error instanceof Error && 'code' in error && error.code === 'ENOENT' ? null : undefined;
  }
  try { return (await stat(path)).isDirectory() ? await realpath(path) : undefined; } catch { return undefined; }
}

/** Registry history includes temporary worktrees. Keep absent paths in the
 * snapshot so their return invalidates the attempt. Never skip the service root. */
export async function workspaceSnapshot(workspaces: readonly string[], required: string | undefined,
  resolveWorkspace = workspacePath) {
  const paths = new Map<string, string | null>();
  const entries = new Set(workspaces);
  if (required) entries.add(required);
  const observed = await Promise.all([...entries].map(async workspace => [workspace, await resolveWorkspace(workspace)] as const));
  for (const [workspace, path] of observed) {
    if (path === undefined || (path === null && workspace === required)) return;
    paths.set(workspace, path);
  }
  return paths;
}

export function sameWorkspaces(before: Map<string, string | null>, after: Map<string, string | null> | undefined) {
  return !!after && before.size === after.size && [...before].every(([key, path]) => after.get(key) === path);
}

const isDiscovery = Schema.is(Schema.Struct({
  isError: Schema.optionalKey(Schema.Literal(false)),
  structuredContent: Schema.Struct({ ok: Schema.Literal(true), scope: Schema.Struct({ workspace: Schema.String }) }),
}));

export type ActivationOutcome =
  /** Entry guard refused: no candidate, requests in flight, closing, or an activation already running. */
  | { status: 'skipped' }
  /** The active runtime still holds authoring tasks or drafts. */
  | { status: 'waiting'; tasks: number; drafts: number }
  /** Requests, the registry or the candidate changed during rediscovery, or the service is closing. */
  | { status: 'aborted' }
  | { status: 'activated' };

export interface ActivatorOptions<R> {
  /** GET (no body) or POST (body) a runtime path and return its JSON. */
  fetchRuntime(runtime: R, path: string, body?: unknown): Promise<unknown>;
  /** The registered workspaces to rediscover on the candidate. */
  workspaces(): readonly string[];
  /** Replace the active runtime with `next`. Runs only after every guard passed. */
  swap(next: R): Promise<void>;
  log?: (message: string) => void;
  requiredWorkspace?: string;
  resolveWorkspace?: typeof workspacePath;
}

/**
 * Activation coordinator. Snapshots the registry before checking the active runtime, so a closed gate costs
 * one /health fetch; rediscovers every workspace on the candidate right before the swap, so the
 * candidate sees current manifest exclusions; then re-checks the gate and the request, registry and
 * candidate guards before swapping.
 */
export function createActivator<R>(options: ActivatorOptions<R>) {
  const log = options.log ?? (message => console.error(message));
  const resolveWorkspace = options.resolveWorkspace ?? workspacePath;
  const unavailable = createLogOnce(log);
  let activating = false;

  const registeredPath = async (workspace: string) => {
    const path = await resolveWorkspace(workspace);
    if (!path) {
      unavailable.miss(workspace, `[docs] Registered workspace unavailable: ${workspace}`);
      return path;
    }
    unavailable.hit(workspace, `[docs] Registered workspace available again: ${workspace}`);
    return path;
  };

  /** The waiting outcome when a runtime holds tasks or drafts, else undefined. */
  const gate = (runtime: R) => Effect.gen(function* () {
    const health = yield* attempt(() => options.fetchRuntime(runtime, '/health'));
    if (!hasAuthoringCounts(health)) return yield* new ActivationFailed({ message: 'Missing or invalid runtime authoring counts' });
    if (!canActivate(health)) return { status: 'waiting', tasks: health.tasks, drafts: health.drafts } as const;
  });

  const activateEffect = (active: R, next: R, unchanged: () => boolean) => Effect.gen(function* () {
    const snapshot = () => workspaceSnapshot(options.workspaces(), options.requiredWorkspace, registeredPath);
    const paths = yield* attempt(snapshot);
    if (!paths || !unchanged()) return { status: 'aborted' } as const;
    const closed = yield* gate(active);
    if (closed) return closed;
    for (const [workspace, path] of paths) {
      if (!unchanged()) return { status: 'aborted' } as const;
      if (path === null) continue;
      const result = yield* attempt(() => options.fetchRuntime(next, '/rpc', { workspace, name: 'docs_capabilities', arguments: {} }));
      if (!isDiscovery(result) || result.structuredContent.scope.workspace !== path) {
        return yield* new ActivationFailed({ message: 'Replacement could not rediscover registered workspace' });
      }
    }
    if (!unchanged()) return { status: 'aborted' } as const;
    const candidateGate = yield* gate(next);
    if (candidateGate) return candidateGate;
    const reopened = yield* gate(active);
    if (reopened) return reopened;
    const current = yield* attempt(snapshot);
    if (!sameWorkspaces(paths, current) || !unchanged()) return { status: 'aborted' } as const;
    yield* attempt(() => options.swap(next));
    return { status: 'activated' } as const;
  });

  /** Promise facade of one activation. It rejects with ActivationFailed. */
  function activate(guards: ActivationGuards<R>): Promise<ActivationOutcome> {
    const window = activationWindow(guards);
    if (window?.candidate === undefined || activating) return Promise.resolve({ status: 'skipped' });
    activating = true;
    return Effect.runPromise(activateEffect(window.active, window.candidate, window.unchanged).pipe(Effect.ensuring(Effect.sync(() => { activating = false; }))));
  }

  return { activate, get activating() { return activating; } };
}

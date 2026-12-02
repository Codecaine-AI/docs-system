import { existsSync } from 'node:fs';
import { Data, Effect } from 'effect';
import { canActivate, createLogOnce } from './activation-policy';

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
  fetchRuntime(runtime: R, path: string, body?: unknown): Promise<any>;
  /** The registered workspaces to rediscover on the candidate. */
  workspaces(): readonly string[];
  /** Replace the active runtime with `next`. Runs only after every guard passed. */
  swap(next: R): Promise<void>;
  log?: (message: string) => void;
  exists?: (path: string) => boolean;
}

/**
 * Activation coordinator. Checks the active runtime's task/draft gate first, so a closed gate costs
 * one /health fetch; rediscovers every workspace on the candidate right before the swap, so the
 * candidate sees current manifest exclusions; then re-checks the gate and the request, registry and
 * candidate guards before swapping.
 */
export function createActivator<R>(options: ActivatorOptions<R>) {
  const log = options.log ?? (message => console.error(message));
  const exists = options.exists ?? existsSync;
  const unavailable = createLogOnce(log);
  let activating = false;

  /** The waiting outcome when the active runtime holds tasks or drafts, else undefined. */
  const gate = (active: R | undefined): Effect.Effect<ActivationOutcome | undefined, ActivationFailed> => {
    if (!active) return Effect.succeed(undefined);
    return attempt(() => options.fetchRuntime(active, '/health')).pipe(
      Effect.map((health): ActivationOutcome | undefined => canActivate(health) ? undefined : { status: 'waiting', tasks: health.tasks ?? 0, drafts: health.drafts ?? 0 }),
    );
  };

  const activateEffect = (guards: ActivationGuards<R>, next: R) => Effect.gen(function* () {
    const closed = yield* gate(guards.active());
    if (closed) return closed;
    const revision = guards.registryRevision();
    const requests = guards.requestRevision();
    for (const workspace of options.workspaces()) {
      if (!exists(workspace)) { unavailable.miss(workspace, `[docs] Registered workspace unavailable: ${workspace}`); continue; }
      unavailable.hit(workspace, `[docs] Registered workspace available again: ${workspace}`);
      const result = yield* attempt(() => options.fetchRuntime(next, '/rpc', { workspace, name: 'docs_capabilities', arguments: {} }));
      if (result?.isError) return yield* new ActivationFailed({ message: 'Replacement could not rediscover registered workspace' });
    }
    const reopened = yield* gate(guards.active());
    if (reopened) return reopened;
    if (guards.activeRequests() || requests !== guards.requestRevision() || revision !== guards.registryRevision() || guards.candidate() !== next || guards.closing()) return { status: 'aborted' } as const;
    yield* attempt(() => options.swap(next));
    return { status: 'activated' } as const;
  });

  /** Promise facade of one activation. It rejects with ActivationFailed. */
  function activate(guards: ActivationGuards<R>): Promise<ActivationOutcome> {
    const next = guards.candidate();
    if (next === undefined || guards.activeRequests() || guards.closing() || activating) return Promise.resolve({ status: 'skipped' });
    activating = true;
    return Effect.runPromise(activateEffect(guards, next).pipe(Effect.ensuring(Effect.sync(() => { activating = false; }))));
  }

  return { activate, get activating() { return activating; } };
}

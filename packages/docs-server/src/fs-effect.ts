import { Data, Effect } from "effect";

/**
 * A filesystem or chokepoint call failed. `cause` is the original error (an errno error, a
 * DocsPathRefusal, a JSON parse error), kept as it is so a caller can still read its code or status.
 */
export class FsError extends Data.TaggedError("FsError")<{ readonly cause: unknown }> {}

/** An async filesystem call as an Effect: its rejection becomes an FsError. */
export const tryFs = <A>(evaluate: () => PromiseLike<A>): Effect.Effect<A, FsError> =>
  Effect.tryPromise({ try: evaluate, catch: (cause) => new FsError({ cause }) });

/** A sync filesystem or chokepoint call as an Effect: its throw becomes an FsError. */
export const trySyncFs = <A>(evaluate: () => A): Effect.Effect<A, FsError> =>
  Effect.try({ try: evaluate, catch: (cause) => new FsError({ cause }) });

/**
 * Runs an Effect for a Promise caller. A typed failure rejects with the tagged error; an FsError
 * rejects with its original error, so callers see the same error they saw before the port.
 */
export function runFsPromise<A, E>(effect: Effect.Effect<A, E | FsError>): Promise<A> {
  return Effect.runPromise(
    Effect.catch(effect, (error) => (error instanceof FsError ? Effect.die(error.cause) : Effect.fail(error))),
  );
}

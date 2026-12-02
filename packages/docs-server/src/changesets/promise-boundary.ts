// The edge between the Effect code of the change-set, proposal, history and file-management modules and the
// Promise APIs they call (the path mutex, the docs-root chokepoint, the bundle loaders). Each exported operation
// keeps its Promise facade: the facade runs its Effect once, and an unanswered failure rejects with the error
// the code before the port threw.
import { Data, Effect } from "effect";

import { withPathLock } from "../path-mutex";

/** A Promise API failed in a way the calling module does not answer. `cause` is its error as it was. */
export class Unanswered extends Data.TaggedError("Unanswered")<{ readonly cause: unknown }> {}

export const isUnanswered = (error: unknown): error is Unanswered => error instanceof Unanswered;

/** The error as the code before the port threw it: an Unanswered failure's own error, else the error itself. */
export const originalError = (error: unknown): unknown => (isUnanswered(error) ? error.cause : error);

/** Calls a Promise API. A rejection becomes an Unanswered failure that keeps the error. */
export const attempt = <A>(run: () => Promise<A>): Effect.Effect<A, Unanswered> =>
  Effect.tryPromise({ try: run, catch: (cause) => new Unanswered({ cause }) });

/** Calls a sync API that throws, such as a docs-root guard. A throw becomes an Unanswered failure that keeps the error. */
export const attemptSync = <A>(run: () => A): Effect.Effect<A, Unanswered> =>
  Effect.try({ try: run, catch: (cause) => new Unanswered({ cause }) });

/** The Node error code of an Unanswered failure, if it has one. */
export const errnoCode = (error: Unanswered): string | undefined =>
  (error.cause as NodeJS.ErrnoException | null)?.code;

/** An error's message, as the code before the port wrote it into a detail. */
export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Runs one operation for a Promise caller: an Unanswered failure rejects with its original error, as before the port. */
export const runFacade = <A, E>(effect: Effect.Effect<A, E | Unanswered>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.catchIf(isUnanswered, (error) => Effect.die(error.cause))));

/** Runs `work` holding the path mutex of each path in `paths`, taken in that order. */
export function withOrderedLocks<A>(paths: readonly string[], work: () => Promise<A>): Promise<A> {
  const acquire = (index: number): Promise<A> => {
    const path = paths[index];
    return path === undefined ? work() : withPathLock(path, () => acquire(index + 1));
  };
  return acquire(0);
}

/** The JSON value of `text`, or undefined when it is not JSON. */
export function parseJson(text: string): { value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) };
  } catch {
    return undefined;
  }
}

// The failure and the one runner of a dev script (scripts/, hill-climb/, evals/, objectives/, proposals/).
// A script's expected failure (a bad argument, a missing env var, a failed child process) is a ScriptFailure
// in the Effect error channel. runScript is the one runner at the script entry: it prints the message and sets
// exit code 1, the same outcome an uncaught throw had.
import { Config, Data, Effect, Option } from "effect"

export class ScriptFailure extends Data.TaggedError("ScriptFailure")<{
  readonly message: string
  readonly cause?: unknown
}> {}

/** Run a promise-returning step in the Effect error channel. A rejection becomes a ScriptFailure with the same message. */
export const io = <A>(run: () => PromiseLike<A>): Effect.Effect<A, ScriptFailure> =>
  Effect.tryPromise({
    try: async () => run(),
    catch: (cause) => new ScriptFailure({ message: cause instanceof Error ? cause.message : String(cause), cause }),
  })

/** Run a sync step that can throw (JSON.parse, a fs call) in the Effect error channel. */
export const attempt = <A>(run: () => A): Effect.Effect<A, ScriptFailure> =>
  Effect.try({
    try: run,
    catch: (cause) => new ScriptFailure({ message: cause instanceof Error ? cause.message : String(cause), cause }),
  })

/** An env var, or undefined when it is unset or empty. Read at the script entry through Config. */
export const optionalEnv = (name: string): Effect.Effect<string | undefined> =>
  Config.option(Config.String(name)).pipe(
    Effect.map((value) => Option.getOrUndefined(value) || undefined),
    Effect.orDie,
  )

/** An env var the script cannot run without: the failure says "Set NAME.". */
export const requiredEnv = (name: string): Effect.Effect<string, ScriptFailure> =>
  optionalEnv(name).pipe(
    Effect.flatMap((value) => (value === undefined ? Effect.fail(new ScriptFailure({ message: `Set ${name}.` })) : Effect.succeed(value))),
  )

/** The one runner of a script entry. */
export const runScript = (program: Effect.Effect<unknown, ScriptFailure>): Promise<void> =>
  Effect.runPromise(
    program.pipe(
      Effect.catch((failure) =>
        Effect.sync(() => {
          console.error(failure.message)
          process.exitCode = 1
        }),
      ),
    ),
  ).then(() => undefined)

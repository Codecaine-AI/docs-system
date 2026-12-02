// The Electron main process as an Effect program. It touches Electron and the
// child process only through the ElectronHost and DocsServerLauncher services,
// so the headless test runs it with fakes. main.ts provides the live layers
// and is the one runner.
import { Cause, Config, Context, Data, Effect, Option, Queue, Ref, Schedule, Schema, type Duration } from "effect";
import * as http from "node:http";

// ---------------------------------------------------------------------------
// Services
// ---------------------------------------------------------------------------

/** The BrowserWindow options of the workbench window. */
export interface WorkbenchWindowOptions {
  readonly width: number;
  readonly height: number;
  readonly minWidth: number;
  readonly minHeight: number;
  readonly title: string;
  readonly webPreferences: { readonly contextIsolation: boolean; readonly nodeIntegration: boolean };
}

/** One window to open: its options, its URL and the rule for the URLs it may load itself. */
export interface WorkbenchWindowSpec {
  readonly options: WorkbenchWindowOptions;
  readonly url: string;
  /** True: the window loads the URL. False: the host denies it and calls `onExternal`. */
  readonly isAllowedUrl: (url: string) => boolean;
  /** Receives each denied URL (window.open or will-navigate). It must not block. */
  readonly onExternal: (url: string) => void;
}

/** app.whenReady() rejected. */
export class ElectronStartError extends Data.TaggedError("ElectronStartError")<{ readonly message: string }> {}

/** The Electron calls the main process uses. */
export class ElectronHost extends Context.Service<ElectronHost, {
  /** app.whenReady(). */
  readonly whenReady: Effect.Effect<void, ElectronStartError>;
  /** app.quit(). */
  readonly quit: Effect.Effect<void>;
  /** Completes on the first app "before-quit" or "quit" event. */
  readonly quitRequested: Effect.Effect<void>;
  /** Completes on the app "window-all-closed" event. */
  readonly windowAllClosed: Effect.Effect<void>;
  /** new BrowserWindow(options), its webContents handlers, then loadURL(url). */
  readonly openWindow: (spec: WorkbenchWindowSpec) => Effect.Effect<void>;
  /** dialog.showErrorBox(title, message). */
  readonly showErrorBox: (title: string, message: string) => Effect.Effect<void>;
  /** shell.openExternal(url). A failure is ignored, as before. */
  readonly openExternal: (url: string) => Effect.Effect<void>;
}>()("docs-workbench/ElectronHost") {}

/** How the docs server process ended. */
export type ServerExit =
  | { readonly _tag: "Exited"; readonly code: number | null; readonly signal: string | null }
  | { readonly _tag: "SpawnFailed"; readonly code: string | undefined; readonly message: string };

/** A running docs server process. */
export interface ServerProcess {
  /** Completes when the process ends or fails to start. */
  readonly exited: Effect.Effect<ServerExit>;
  /** Sends SIGTERM when the process still runs. Safe to call more than once. */
  readonly terminate: Effect.Effect<void>;
}

/** Starts `bun <args>` in a folder with inherited stdio. */
export class DocsServerLauncher extends Context.Service<DocsServerLauncher, {
  readonly spawn: (command: string, args: ReadonlyArray<string>, cwd: string) => Effect.Effect<ServerProcess>;
}>()("docs-workbench/DocsServerLauncher") {}

// ---------------------------------------------------------------------------
// Errors: each one is one error dialog. Only the runner shows them.
// ---------------------------------------------------------------------------

export class InvalidServerPort extends Data.TaggedError("InvalidServerPort")<{ readonly received: string }> {}
export class InvalidUiPort extends Data.TaggedError("InvalidUiPort")<{ readonly received: string }> {}
export class BunMissing extends Data.TaggedError("BunMissing")<{}> {}
export class ServerSpawnFailed extends Data.TaggedError("ServerSpawnFailed")<{ readonly message: string }> {}
export class DocsServerCrashed extends Data.TaggedError("DocsServerCrashed")<{ readonly reason: string }> {}
export class DocsServerDidNotStart extends Data.TaggedError("DocsServerDidNotStart")<{
  readonly url: string;
  readonly lastError: string;
}> {}

export type WorkbenchError =
  | ElectronStartError
  | InvalidServerPort
  | InvalidUiPort
  | BunMissing
  | ServerSpawnFailed
  | DocsServerCrashed
  | DocsServerDidNotStart;

// ---------------------------------------------------------------------------
// Config: argv first, then DOCS_DEV, DOCS_ROOT, DOCS_PORT and DOCS_UI_PORT
// ---------------------------------------------------------------------------

export interface WorkbenchConfig {
  readonly dev: boolean;
  readonly docsRoot: string;
  readonly port: number;
  /** Set in dev mode only: the vite UI port the window loads. */
  readonly uiPort: number | undefined;
}

const PortNumber = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 }));
const decodePort = Schema.decodeUnknownEffect(PortNumber);

const optionalEnv = (name: string) =>
  Config.option(Config.String(name)).pipe(Config.map(Option.getOrUndefined));

const environment = Config.all({
  DOCS_DEV: optionalEnv("DOCS_DEV"),
  DOCS_ROOT: optionalEnv("DOCS_ROOT"),
  DOCS_PORT: optionalEnv("DOCS_PORT"),
  DOCS_UI_PORT: optionalEnv("DOCS_UI_PORT"),
});

/** `--name value` from argv; an empty value counts as absent, as `||` did. */
const optionValue = (argv: ReadonlyArray<string>, name: string): string | undefined => {
  const index = argv.indexOf(name);
  const value = index === -1 ? undefined : argv[index + 1];
  return value === "" ? undefined : value;
};

/** Decodes argv and the environment. Fails with the error behind the matching dialog. */
export const readWorkbenchConfig = Effect.fn("readWorkbenchConfig")(function* (argv: ReadonlyArray<string>) {
  const env = yield* environment.pipe(Effect.orElseSucceed(() => ({
    DOCS_DEV: undefined, DOCS_ROOT: undefined, DOCS_PORT: undefined, DOCS_UI_PORT: undefined,
  })));
  const dev = argv.includes("--dev") || env.DOCS_DEV === "1";
  const docsRoot = optionValue(argv, "--root") ?? env.DOCS_ROOT ?? "docs";
  const portValue = optionValue(argv, "--port") ?? env.DOCS_PORT ?? (dev ? "4803" : "4802");
  const port = yield* decodePort(Number(portValue)).pipe(
    Effect.mapError(() => new InvalidServerPort({ received: portValue })),
  );
  if (!dev) {
    const config: WorkbenchConfig = { dev, docsRoot, port, uiPort: undefined };
    return config;
  }
  const uiPortValue = optionValue(argv, "--ui-port") ?? env.DOCS_UI_PORT ?? String(port + 1);
  const uiPort = yield* decodePort(Number(uiPortValue)).pipe(
    Effect.mapError(() => new InvalidUiPort({ received: uiPortValue })),
  );
  const config: WorkbenchConfig = { dev, docsRoot, port, uiPort };
  return config;
});

/** The URL the window loads: the vite UI in dev mode, else the docs server. */
export const serverUrlOf = (config: WorkbenchConfig) =>
  `http://127.0.0.1:${config.uiPort ?? config.port}/`;

/** The `bun` arguments of the docs server, run from the repo root. */
export const serverArgsOf = (config: WorkbenchConfig): ReadonlyArray<string> => [
  "packages/docs-cli/src/index.ts",
  "serve",
  "--root",
  config.docsRoot,
  ...(config.dev ? ["--dev"] : []),
  "--port",
  String(config.port),
  ...(config.uiPort !== undefined ? ["--ui-port", String(config.uiPort)] : []),
];

// ---------------------------------------------------------------------------
// Window rules
// ---------------------------------------------------------------------------

export const WINDOW_OPTIONS: WorkbenchWindowOptions = {
  width: 1440,
  height: 900,
  minWidth: 1280,
  minHeight: 800,
  title: "Docs Workbench",
  webPreferences: {
    contextIsolation: true,
    nodeIntegration: false,
  },
};

/** The window itself loads only localhost and 127.0.0.1 URLs. Every other URL opens outside. */
export function isLocalUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const hostname = new URL(url).hostname;
  return hostname === "localhost" || hostname === "127.0.0.1";
}

// ---------------------------------------------------------------------------
// Docs server: a scoped child process and the wait for its first answer
// ---------------------------------------------------------------------------

/** Starts the docs server. Closing the scope sends SIGTERM. */
export const docsServer = (config: WorkbenchConfig, repoRoot: string) =>
  Effect.gen(function* () {
    const launcher = yield* DocsServerLauncher;
    return yield* Effect.acquireRelease(
      launcher.spawn("bun", serverArgsOf(config), repoRoot),
      (server) => server.terminate,
    );
  });

/** Fails with the dialog error for an unexpected end of the server process. */
export const watchServer = (server: ServerProcess) =>
  server.exited.pipe(
    Effect.flatMap((exit): Effect.Effect<never, BunMissing | ServerSpawnFailed | DocsServerCrashed> => {
      if (exit._tag === "SpawnFailed") {
        return exit.code === "ENOENT"
          ? Effect.fail(new BunMissing())
          : Effect.fail(new ServerSpawnFailed({ message: exit.message }));
      }
      const reason = exit.signal ? `signal ${exit.signal}` : `exit code ${exit.code}`;
      return Effect.fail(new DocsServerCrashed({ reason }));
    }),
  );

class ProbeFailed extends Data.TaggedError("ProbeFailed")<{ readonly message: string }> {}

/** One GET of the URL. Any HTTP answer counts: the server is up. */
const probe = (url: string) =>
  Effect.callback<void, ProbeFailed>((resume) => {
    const request = http.get(url, (response) => {
      response.resume();
      resume(Effect.void);
    });
    request.once("error", (error) => resume(Effect.fail(new ProbeFailed({ message: error.message }))));
    return Effect.sync(() => {
      request.destroy();
    });
  });

export interface WaitTimings {
  readonly retryEvery: Duration.Input;
  readonly requestTimeout: Duration.Input;
  readonly total: Duration.Input;
}

export const WAIT_TIMINGS: WaitTimings = { retryEvery: "250 millis", requestTimeout: "2 seconds", total: "90 seconds" };

/** Polls the URL every 250 ms, each request capped at 2 s, for at most 90 s. */
export const waitForServer = (url: string, timings: WaitTimings = WAIT_TIMINGS) =>
  Effect.gen(function* () {
    const lastError = yield* Ref.make("no response received");
    const attempt = probe(url).pipe(
      Effect.timeoutOrElse({
        duration: timings.requestTimeout,
        orElse: () => Effect.fail(new ProbeFailed({ message: "request timed out" })),
      }),
      Effect.tapError((error) => Ref.set(lastError, error.message)),
    );
    yield* attempt.pipe(
      Effect.retry(Schedule.spaced(timings.retryEvery)),
      Effect.timeoutOrElse({
        duration: timings.total,
        orElse: () =>
          Ref.get(lastError).pipe(
            Effect.flatMap((message) => Effect.fail(new DocsServerDidNotStart({ url, lastError: message }))),
          ),
      }),
    );
  });

// ---------------------------------------------------------------------------
// The program
// ---------------------------------------------------------------------------

export interface WorkbenchInput {
  readonly argv: ReadonlyArray<string>;
  readonly repoRoot: string;
  readonly timings?: WaitTimings | undefined;
}

/**
 * Waits for Electron, reads the config, starts the docs server, waits for its
 * first answer and opens one window. Then it runs until the app quits. A
 * quit, an interrupt or a failure closes the scope, which stops the server.
 */
export const workbenchProgram = (input: WorkbenchInput) =>
  Effect.gen(function* () {
    const host = yield* ElectronHost;

    const start = Effect.gen(function* () {
      yield* host.whenReady;
      const config = yield* readWorkbenchConfig(input.argv);
      const server = yield* docsServer(config, input.repoRoot);
      const url = serverUrlOf(config);
      const external = yield* Queue.unbounded<string>();

      const open = Effect.gen(function* () {
        yield* waitForServer(url, input.timings);
        yield* host.openWindow({
          options: WINDOW_OPTIONS,
          url,
          isAllowedUrl: isLocalUrl,
          onExternal: (target) => {
            Queue.offerUnsafe(external, target);
          },
        });
        // Every URL the window refuses opens in the default browser.
        return yield* Queue.take(external).pipe(Effect.flatMap(host.openExternal), Effect.forever);
      });

      // Closing the last window quits the app, which ends the program through quitRequested.
      const closeQuits = host.windowAllClosed.pipe(Effect.andThen(host.quit), Effect.andThen(Effect.never));
      return yield* Effect.raceFirst(Effect.raceFirst(open, watchServer(server)), closeQuits);
    }).pipe(Effect.scoped);

    // The app quitting ends the program at any step; the scope then stops the server.
    yield* Effect.raceFirst(host.quitRequested, start);
  });

/** The title and text of the error dialog for each failure. */
export const errorDialog = (error: WorkbenchError): { readonly title: string; readonly message: string } => {
  if (error instanceof InvalidServerPort) {
    return { title: "Invalid docs server port", message: `Expected a port from 1 to 65535, received "${error.received}".` };
  }
  if (error instanceof InvalidUiPort) {
    return { title: "Invalid docs UI port", message: `Expected a port from 1 to 65535, received "${error.received}".` };
  }
  if (error instanceof BunMissing) {
    return { title: "Bun is required", message: "Could not start the docs server because bun is not installed or is not on PATH." };
  }
  if (error instanceof ServerSpawnFailed) return { title: "Could not start docs server", message: error.message };
  if (error instanceof DocsServerCrashed) {
    return { title: "Docs server crashed", message: `The docs server exited unexpectedly (${error.reason}).` };
  }
  if (error instanceof DocsServerDidNotStart) {
    return {
      title: "Docs server did not start",
      message: `Timed out after 90 seconds waiting for ${error.url}\n\nLast error: ${error.lastError}`,
    };
  }
  return { title: "Could not start Docs Workbench", message: error.message };
};

/**
 * The program as the runner starts it. A failure shows its one error dialog,
 * then quits. An interrupt (SIGINT or SIGTERM) quits after the finalizers
 * stopped the server. A defect shows the generic start dialog.
 */
export const runnableWorkbench = (input: WorkbenchInput) =>
  Effect.gen(function* () {
    const host = yield* ElectronHost;
    yield* workbenchProgram(input).pipe(
      Effect.catchCause((cause) => {
        if (Cause.hasInterruptsOnly(cause)) return Effect.void;
        const error = Cause.squash(cause);
        const dialog = isWorkbenchError(error)
          ? errorDialog(error)
          : { title: "Could not start Docs Workbench", message: error instanceof Error ? error.message : String(error) };
        return host.showErrorBox(dialog.title, dialog.message).pipe(Effect.andThen(host.quit));
      }),
      Effect.onInterrupt(() => host.quit),
    );
  });

const isWorkbenchError = (error: unknown): error is WorkbenchError =>
  error instanceof ElectronStartError ||
  error instanceof InvalidServerPort ||
  error instanceof InvalidUiPort ||
  error instanceof BunMissing ||
  error instanceof ServerSpawnFailed ||
  error instanceof DocsServerCrashed ||
  error instanceof DocsServerDidNotStart;

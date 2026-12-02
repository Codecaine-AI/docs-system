import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createServer, type Server } from "node:http";
import { ConfigProvider, Deferred, Effect, Fiber } from "effect";
import {
  DocsServerLauncher,
  ElectronHost,
  runnableWorkbench,
  type ServerExit,
  type WaitTimings,
  type WorkbenchWindowSpec,
} from "./program";

// A real HTTP answer for the wait-for-server poll. Ports 4670-4679 are the test range.
const SERVED_PORT = 4671;
const SILENT_PORT = 4672;
// node:http, not Bun.serve: the test preload replaces the global Response with happy-dom's.
let served: Server | undefined;
beforeAll(async () => {
  const server = createServer((_request, response) => response.end("ok"));
  await new Promise<void>((resolve) => server.listen(SERVED_PORT, "127.0.0.1", resolve));
  served = server;
});
afterAll(async () => {
  await new Promise((resolve) => served?.close(resolve));
});

const FAST: WaitTimings = { retryEvery: "10 millis", requestTimeout: "200 millis", total: "400 millis" };

/** A fake Electron and a fake docs server process that record every call. */
function fakes() {
  const record = {
    windows: [] as WorkbenchWindowSpec[],
    dialogs: [] as Array<[string, string]>,
    external: [] as string[],
    spawned: [] as Array<{ command: string; args: ReadonlyArray<string>; cwd: string }>,
    quits: 0,
    terminations: 0,
  };
  const quitRequested = Deferred.makeUnsafe<void>();
  const serverExit = Deferred.makeUnsafe<ServerExit>();
  const windowOpened = Promise.withResolvers<WorkbenchWindowSpec>();
  const externalWaiters: Array<{ count: number; resolve: () => void }> = [];

  const host = ElectronHost.of({
    whenReady: Effect.void,
    // Like app.quit(): it emits before-quit.
    quit: Effect.sync(() => {
      record.quits += 1;
      Deferred.doneUnsafe(quitRequested, Effect.void);
    }),
    quitRequested: Deferred.await(quitRequested),
    windowAllClosed: Effect.never,
    openWindow: (spec) =>
      Effect.sync(() => {
        record.windows.push(spec);
        windowOpened.resolve(spec);
      }),
    showErrorBox: (title, message) => Effect.sync(() => { record.dialogs.push([title, message]); }),
    openExternal: (url) =>
      Effect.sync(() => {
        record.external.push(url);
        for (const waiter of externalWaiters) if (record.external.length >= waiter.count) waiter.resolve();
      }),
  });
  const launcher = DocsServerLauncher.of({
    spawn: (command, args, cwd) =>
      Effect.sync(() => {
        record.spawned.push({ command, args, cwd });
        return {
          exited: Deferred.await(serverExit),
          terminate: Effect.sync(() => { record.terminations += 1; }),
        };
      }),
  });

  /** What the live webContents handlers do with a URL the page opens or navigates to. */
  const navigate = (spec: WorkbenchWindowSpec, url: string) => {
    if (spec.isAllowedUrl(url)) return "allow";
    spec.onExternal(url);
    return "deny";
  };

  const start = (argv: ReadonlyArray<string>, env: Record<string, string> = {}) =>
    Effect.runFork(
      runnableWorkbench({ argv: ["electron", "electron/main.cjs", ...argv], repoRoot: "/repo", timings: FAST }).pipe(
        Effect.provideService(ElectronHost, host),
        Effect.provideService(DocsServerLauncher, launcher),
        Effect.provideService(ConfigProvider.ConfigProvider, ConfigProvider.fromEnvRecord(env)),
      ),
    );

  return {
    record,
    start,
    navigate,
    windowOpened: windowOpened.promise,
    /** Resolves once shell.openExternal has received `count` URLs. */
    externalOpened: (count: number) => new Promise<void>((resolve) => {
      if (record.external.length >= count) resolve();
      else externalWaiters.push({ count, resolve });
    }),
    exitServer: (exit: ServerExit) => Deferred.doneUnsafe(serverExit, Effect.succeed(exit)),
    quit: () => Deferred.doneUnsafe(quitRequested, Effect.void),
  };
}

const finished = <A, E>(fiber: Fiber.Fiber<A, E>) => Effect.runPromise(Fiber.await(fiber));

describe("Electron main program", () => {
  test("a good start spawns the docs server and opens one window at its URL; quit stops the server", async () => {
    const app = fakes();
    const fiber = app.start(["--port", String(SERVED_PORT), "--root", "my-docs"]);
    const spec = await app.windowOpened;

    expect(app.record.spawned).toEqual([{
      command: "bun",
      args: ["packages/docs-cli/src/index.ts", "serve", "--root", "my-docs", "--port", String(SERVED_PORT)],
      cwd: "/repo",
    }]);
    expect(app.record.windows).toHaveLength(1);
    expect(spec.url).toBe(`http://127.0.0.1:${SERVED_PORT}/`);
    expect(spec.options).toEqual({
      width: 1440, height: 900, minWidth: 1280, minHeight: 800, title: "Docs Workbench",
      webPreferences: { contextIsolation: true, nodeIntegration: false },
    });
    expect(app.record.terminations).toBe(0);

    app.quit();
    await finished(fiber);
    expect(app.record.terminations).toBe(1);
    expect(app.record.dialogs).toEqual([]);
  });

  test("local URLs stay in the window and external URLs go to shell.openExternal", async () => {
    const app = fakes();
    const fiber = app.start(["--port", String(SERVED_PORT)]);
    const spec = await app.windowOpened;

    expect(app.navigate(spec, `http://localhost:${SERVED_PORT}/#/doc`)).toBe("allow");
    expect(app.navigate(spec, "http://127.0.0.1:9/page")).toBe("allow");
    expect(app.navigate(spec, "https://github.com/a/b")).toBe("deny");
    expect(app.navigate(spec, "not a url")).toBe("deny");
    await app.externalOpened(2);
    expect(app.record.external).toEqual(["https://github.com/a/b", "not a url"]);

    app.quit();
    await finished(fiber);
  });

  test("a bad port shows the Invalid docs server port dialog, quits and starts no server", async () => {
    const app = fakes();
    await finished(app.start(["--port", "70000"]));
    expect(app.record.dialogs).toEqual([["Invalid docs server port", 'Expected a port from 1 to 65535, received "70000".']]);
    expect(app.record.quits).toBe(1);
    expect(app.record.spawned).toEqual([]);
  });

  test("a bad DOCS_UI_PORT in dev mode shows the Invalid docs UI port dialog", async () => {
    const app = fakes();
    await finished(app.start([], { DOCS_DEV: "1", DOCS_UI_PORT: "abc" }));
    expect(app.record.dialogs).toEqual([["Invalid docs UI port", 'Expected a port from 1 to 65535, received "abc".']]);
    expect(app.record.quits).toBe(1);
  });

  test("dev mode reads the env, passes --dev and --ui-port, and opens the UI port", async () => {
    const app = fakes();
    const fiber = app.start([], { DOCS_DEV: "1", DOCS_PORT: "4679", DOCS_UI_PORT: String(SERVED_PORT), DOCS_ROOT: "kb" });
    const spec = await app.windowOpened;
    expect(app.record.spawned[0]?.args).toEqual([
      "packages/docs-cli/src/index.ts", "serve", "--root", "kb", "--dev", "--port", "4679", "--ui-port", String(SERVED_PORT),
    ]);
    expect(spec.url).toBe(`http://127.0.0.1:${SERVED_PORT}/`);
    app.quit();
    await finished(fiber);
  });

  test("a server exit shows the Docs server crashed dialog, quits and runs the kill finalizer", async () => {
    const app = fakes();
    const fiber = app.start(["--port", String(SILENT_PORT)]);
    app.exitServer({ _tag: "Exited", code: 1, signal: null });
    await finished(fiber);
    expect(app.record.dialogs).toEqual([["Docs server crashed", "The docs server exited unexpectedly (exit code 1)."]]);
    expect(app.record.quits).toBe(1);
    expect(app.record.terminations).toBe(1);
    expect(app.record.windows).toEqual([]);
  });

  test("a missing bun shows the Bun is required dialog", async () => {
    const app = fakes();
    const fiber = app.start(["--port", String(SILENT_PORT)]);
    app.exitServer({ _tag: "SpawnFailed", code: "ENOENT", message: "spawn bun ENOENT" });
    await finished(fiber);
    expect(app.record.dialogs).toEqual([[
      "Bun is required",
      "Could not start the docs server because bun is not installed or is not on PATH.",
    ]]);
  });

  test("a server that never answers shows the Docs server did not start dialog with the last error", async () => {
    const app = fakes();
    await finished(app.start(["--port", String(SILENT_PORT)]));
    expect(app.record.dialogs).toHaveLength(1);
    const [title, message] = app.record.dialogs[0] ?? ["", ""];
    expect(title).toBe("Docs server did not start");
    expect(message).toStartWith(`Timed out after 90 seconds waiting for http://127.0.0.1:${SILENT_PORT}/\n\nLast error: `);
    expect(message).toMatch(/ECONNREFUSED/);
    expect(app.record.terminations).toBe(1);
  });

  test("an interrupt (SIGINT or SIGTERM) kills the server and quits the app", async () => {
    const app = fakes();
    const fiber = app.start(["--port", String(SERVED_PORT)]);
    await app.windowOpened;
    fiber.interruptUnsafe();
    await finished(fiber);
    expect(app.record.terminations).toBe(1);
    expect(app.record.quits).toBe(1);
    expect(app.record.dialogs).toEqual([]);
  });
});

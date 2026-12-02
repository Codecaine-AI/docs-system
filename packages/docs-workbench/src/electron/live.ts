// The live ElectronHost and DocsServerLauncher layers. Only this module and
// main.ts import electron and node:child_process; the program and its test do not.
import { spawn } from "node:child_process";
import { app, BrowserWindow, dialog, shell } from "electron";
import { Data, Deferred, Effect, Layer } from "effect";
import {
  DocsServerLauncher,
  ElectronHost,
  ElectronStartError,
  type ServerExit,
  type WorkbenchWindowSpec,
} from "./program";

/** shell.openExternal rejected. The program ignores it, as before. */
class ExternalOpenFailed extends Data.TaggedError("ExternalOpenFailed")<{ readonly url: string }> {}

/** Completes on the first of the named app events. */
const appEvent = (names: ReadonlyArray<"before-quit" | "quit" | "window-all-closed">) =>
  Effect.callback<void>((resume) => {
    const listener = () => resume(Effect.void);
    for (const name of names) app.once(name as "quit", listener);
    return Effect.sync(() => {
      for (const name of names) app.removeListener(name as "quit", listener);
    });
  });

const openWindow = (spec: WorkbenchWindowSpec) =>
  Effect.sync(() => {
    const window = new BrowserWindow({ ...spec.options, webPreferences: { ...spec.options.webPreferences } });
    window.webContents.setWindowOpenHandler(({ url }) => {
      if (spec.isAllowedUrl(url)) return { action: "allow" };
      spec.onExternal(url);
      return { action: "deny" };
    });
    window.webContents.on("will-navigate", (event, url) => {
      if (spec.isAllowedUrl(url)) return;
      event.preventDefault();
      spec.onExternal(url);
    });
    void window.loadURL(spec.url);
  });

export const ElectronHostLive = Layer.succeed(ElectronHost, {
  whenReady: Effect.tryPromise({
    try: () => app.whenReady(),
    catch: (cause) => new ElectronStartError({ message: cause instanceof Error ? cause.message : String(cause) }),
  }),
  quit: Effect.sync(() => app.quit()),
  quitRequested: appEvent(["before-quit", "quit"]),
  windowAllClosed: appEvent(["window-all-closed"]),
  openWindow,
  showErrorBox: (title, message) => Effect.sync(() => dialog.showErrorBox(title, message)),
  openExternal: (url) =>
    Effect.tryPromise({ try: () => shell.openExternal(url), catch: () => new ExternalOpenFailed({ url }) }).pipe(
      Effect.ignore,
    ),
});

export const DocsServerLauncherLive = Layer.succeed(DocsServerLauncher, {
  spawn: (command, args, cwd) =>
    Effect.sync(() => {
      const child = spawn(command, [...args], { cwd, stdio: "inherit" });
      // Listen at once: an ENOENT "error" or an early "exit" must not be missed.
      const exited = Deferred.makeUnsafe<ServerExit>();
      child.once("error", (error: NodeJS.ErrnoException) => {
        Deferred.doneUnsafe(exited, Effect.succeed({ _tag: "SpawnFailed", code: error.code, message: error.message }));
      });
      child.once("exit", (code, signal) => {
        Deferred.doneUnsafe(exited, Effect.succeed({ _tag: "Exited", code, signal }));
      });
      return {
        exited: Deferred.await(exited),
        terminate: Effect.sync(() => {
          if (child.pid && child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
        }),
      };
    }),
});

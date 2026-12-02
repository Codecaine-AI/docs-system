import { sharedDocsApiFromConfig, type SharedDocsApiOptions } from "./shared-api";
import { resolve } from "node:path";
import { Data, Effect } from "effect";

import { docsFs } from "@codecaine-ai/docs-index/safe-path";

import { resolveCodeThemesRoot, resolveGlobalThemesRoot } from "@codecaine-ai/docs-server";

import { startDocsServe } from "./server";
import { ensureSpaBuiltEffect, webDir } from "./spa";
import { centralProjectUrlEffect, centralStateDirConfig } from "./central-service";
import { DEFAULT_DEV_UI_PORT, devUiOrigins } from "./dev-origins";

/**
 * `docs-cli serve` connects to the installed central host by default.
 * Explicit standalone mode builds the SPA once (vite build,
 * cached in packages/docs-workbench/web/dist) and serves API + static SPA from ONE port.
 * `--dev` instead starts the API alone and spawns `vite dev` with an /api
 * proxy pointed at it (SPA hot reload; two ports).
 */
export interface RunServeOptions {
  /** Explicit opt-out for isolated renderer development and standalone embedding. */
  standalone?: boolean | undefined;
  sharedApi?: SharedDocsApiOptions | undefined;
  docsRoot: string;
  /** Theme folder used by the theme API; defaults to the docs-root sibling. */
  themesRoot?: string | undefined;
  /**
   * Shared global theme folder; defaults to `<state dir>/themes` when the
   * docs service state directory exists (same root the central service uses).
   * Pass null to serve repo themes only.
   */
  globalThemesRoot?: string | null | undefined;
  /**
   * Central code-theme folder; defaults to `<state dir>/code-themes`
   * (docs-server resolveCodeThemesRoot). Pass null for built-ins only.
   */
  codeThemesRoot?: string | null | undefined;
  port: number;
  /** Bind address. Defaults to loopback — the served docs tree may be private. */
  hostname?: string | undefined;
  dev?: boolean | undefined;
  uiPort?: number | undefined;
  /** Rebuild the SPA even when a build already exists. */
  forceBuild?: boolean | undefined;
  /**
   * Serve as a theme CONSUMER: the viewer pins the repo default theme,
   * hides the style rail, and the server refuses theme writes. For
   * secondary apps that serve their docs with this framework but must
   * inherit the primary docs-system theme rather than tune their own.
   */
  themeLocked?: boolean | undefined;
  log?: ((message: string) => void) | undefined;
}

/** The serve options or the docs root cannot start a server. The message names the fix. */
export class ServeSetupError extends Data.TaggedError("ServeSetupError")<{ readonly message: string }> {}

/** A vite dev process failed to report its exit. */
export class ViteDevError extends Data.TaggedError("ViteDevError")<{ readonly message: string; readonly cause: unknown }> {}

/** The default log of `docs-cli serve`: stderr, so stdout stays clean. */
const logToStderr = (message: string) => console.error(message);

export const runServeEffect = Effect.fn("runServe")(function* (options: RunServeOptions) {
  const log = options.log ?? logToStderr;
  const { docsRoot, port } = options;
  const configuredSharedApi = options.sharedApi ?? (yield* sharedDocsApiFromConfig);
  if (!options.standalone && !configuredSharedApi) {
    const centralUrl = yield* centralProjectUrlEffect(docsRoot, yield* centralStateDirConfig);
    if (centralUrl) {
      const customThemes = options.themesRoot && resolve(options.themesRoot) !== resolve(webDir(), '../../../themes');
      if (options.themeLocked || customThemes) {
        return yield* new ServeSetupError({ message: 'Custom theme serve options require --standalone. The central host uses each registered project\'s configuration.' });
      }
      log(`[docs-workbench] ${centralUrl}`); return;
    }
  }
  const hostname = options.hostname ?? "127.0.0.1";
  const globalThemesRoot =
    options.globalThemesRoot === null ? undefined : (options.globalThemesRoot ?? resolveGlobalThemesRoot());
  const codeThemesRoot =
    options.codeThemesRoot === null ? undefined : (options.codeThemesRoot ?? resolveCodeThemesRoot());
  const displayHost = hostname === "0.0.0.0" ? "localhost" : hostname;

  if (!docsFs(docsRoot).existsSync("")) {
    return yield* new ServeSetupError({ message: `Docs root does not exist: ${docsRoot}` });
  }

  if (options.dev) {
    const devOrigins = devUiOrigins(options.uiPort ?? DEFAULT_DEV_UI_PORT);
    const sharedApi = configuredSharedApi && {
      ...configuredSharedApi,
      allowedBrowserOrigins: [...(configuredSharedApi.allowedBrowserOrigins ?? []), ...devOrigins],
    };
    const api = startDocsServe({
      sharedApi,
      docsRoot,
      themesRoot: options.themesRoot,
      globalThemesRoot,
      codeThemesRoot,
      port,
      hostname,
      staticDir: null,
      pdfOrigins: devOrigins,
      watchFs: true,
      themeLocked: options.themeLocked,
    });
    const apiPort = api.server?.port ?? port;
    log(`[docs-workbench] API listening on http://${displayHost}:${apiPort} (docs root: ${docsRoot})`);
    log(`[docs-workbench] Starting vite dev server (proxying /api -> :${apiPort})...`);
    const viteArgs =
      options.uiPort === undefined
        ? ["bun", "x", "vite"]
        : ["bun", "x", "vite", "--port", String(options.uiPort), "--strictPort", "--host", "127.0.0.1"];
    if (options.uiPort !== undefined) {
      log(`[docs-workbench] UI listening on http://localhost:${options.uiPort}`);
    }
    const proc = Bun.spawn(viteArgs, {
      cwd: webDir(),
      env: { ...process.env, DOCS_API: `http://localhost:${apiPort}` },
      stdout: "inherit",
      stderr: "inherit",
    });
    const shutdown = () => {
      proc.kill();
      process.exit();
    };
    process.on("SIGTERM", shutdown);
    process.on("SIGINT", shutdown);
    process.on("exit", () => proc.kill());
    yield* Effect.tryPromise({
      try: () => proc.exited,
      catch: (cause) => new ViteDevError({ message: "vite dev did not report its exit", cause }),
    });
    process.exit(proc.exitCode ?? 1);
  }

  const staticDir = yield* ensureSpaBuiltEffect({ mode: "serve", force: options.forceBuild, log });
  const app = startDocsServe({
    sharedApi: configuredSharedApi,
    docsRoot,
    themesRoot: options.themesRoot,
    globalThemesRoot,
    codeThemesRoot,
    port,
    hostname,
    staticDir,
    watchFs: true,
    themeLocked: options.themeLocked,
  });
  log(`[docs-workbench] Serving docs from ${docsRoot}`);
  // The bound port, so `--port 0` (an OS-chosen free port) logs its real URL.
  log(`[docs-workbench] http://${displayHost}:${app.server?.port ?? port}`);
});

/**
 * The serve entry: the one runner of the serve program. It rejects with the
 * program's tagged error (or the thrown defect), which `docs-cli` prints.
 */
export function runServe(options: RunServeOptions): Promise<void> {
  return Effect.runPromise(runServeEffect(options));
}

// The Electron main process entry and its one runner. `bun run build:electron`
// bundles it to electron/dist/main.mjs, which electron/main.cjs loads.
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, Layer } from "effect";
import { DocsServerLauncherLive, ElectronHostLive } from "./live";
import { runnableWorkbench } from "./program";

// src/electron/main.ts and electron/dist/main.mjs both sit four folders below the repo root.
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

const fiber = Effect.runFork(
  runnableWorkbench({ argv: process.argv, repoRoot }).pipe(
    Effect.provide(Layer.mergeAll(ElectronHostLive, DocsServerLauncherLive)),
  ),
);

// SIGINT and SIGTERM interrupt the program: its finalizers stop the docs server, then it quits the app.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => fiber.interruptUnsafe());
}

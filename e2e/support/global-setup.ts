import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Builds the viewer SPA before any worker starts. Each worker runs its own
 * `docs serve`, and every one of them would otherwise race to vite-build the
 * same shared dist folder when the SPA sources are newer than the cache.
 * It also writes the run id that keys each worker's fixture root.
 */
export default function globalSetup(): void {
  // The run id of this `playwright test` run. Workers are children of this
  // runner process, so each finds it by its parent pid (e2e/fixtures.ts).
  const rootsDir = path.join(import.meta.dirname, "..", "..", "test-results", "fixture-roots");
  mkdirSync(rootsDir, { recursive: true });
  writeFileSync(path.join(rootsDir, `.run-${process.pid}`), randomUUID());
  execFileSync("bun", [path.join(import.meta.dirname, "build-spa.ts")], { stdio: "inherit" });
}

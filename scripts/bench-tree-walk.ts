// Times walkDocsDir on one docs root, read-only.
//
//   bun scripts/bench-tree-walk.ts <docsRoot> [runs]
//
// Registers the root's codecaine.docs.json exclude globs the way the hub does
// (setDocsRootExclude), walks the root `runs` times (default 3) and prints one
// JSON line per run: ms, folders (dir and bundle nodes), bundles, bytes (the
// JSON the tree route would send) and maxStallMs (the longest gap a 5 ms timer
// saw, less its period). The last line is the load average; a warning goes to
// stderr when the 1-minute average is over 8, because the numbers then say
// more about the machine than about the walk.
import { loadavg } from "node:os";
import { Console, Effect } from "effect";
import { join, resolve } from "node:path";

import { setDocsRootExclude } from "../packages/docs-index/src/paths";
import { DOCS_PROJECT_CONFIG, readDocsProjectConfigSync } from "../packages/docs-index/src/project-policy";
import { io, runScript } from "./lib/script-failure.ts";
import { collectBundlePaths, walkDocsDir, type DocsTreeNode } from "../packages/docs-server/src/docs-tree";

const [rootArg, runsArg] = process.argv.slice(2);
if (!rootArg) {
  console.error("usage: bun scripts/bench-tree-walk.ts <docsRoot> [runs]");
  process.exit(2);
}
const root = resolve(rootArg);
const runs = Math.max(1, Number.parseInt(runsArg ?? "3", 10) || 3);

const config = readDocsProjectConfigSync(join(root, DOCS_PROJECT_CONFIG));
setDocsRootExclude(root, config?.exclude);

const countFolders = (nodes: DocsTreeNode[]): number =>
  nodes.reduce((sum, node) => sum + (node.kind === "file" ? 0 : 1 + countFolders(node.children ?? [])), 0);

const PROBE_MS = 5;

const timedWalk = Effect.fn("timedWalk")(function* () {
  let maxStall = 0;
  let last = performance.now();
  const started = performance.now();
  return yield* Effect.acquireUseRelease(
    Effect.sync(() =>
      setInterval(() => {
        const now = performance.now();
        maxStall = Math.max(maxStall, now - last - PROBE_MS);
        last = now;
      }, PROBE_MS),
    ),
    () =>
      io(() => walkDocsDir(root)).pipe(
        Effect.map((tree) => ({
          ms: Math.round(performance.now() - started),
          folders: countFolders(tree),
          bundles: collectBundlePaths(tree).length,
          bytes: JSON.stringify(tree).length,
          maxStallMs: Math.round(maxStall),
        })),
      ),
    (probe) => Effect.sync(() => clearInterval(probe)),
  );
});

const bench = Effect.gen(function* () {
  for (let run = 0; run < runs; run += 1) {
    yield* Console.log(JSON.stringify(yield* timedWalk()));
  }
  const load = loadavg().map((value) => Math.round(value * 100) / 100);
  yield* Console.log(JSON.stringify({ loadAverage: load, exclude: config?.exclude ?? [] }));
  if (load[0]! > 8) {
    yield* Console.error(`warning: 1-minute load average ${load[0]} is over 8; the machine is busy and these numbers run high`);
  }
});

await runScript(bench);

#!/usr/bin/env bun
/**
 * One-time seed of the page history: records the current bytes of every
 * doc.json page of a docs project as its first version (writer `seed`, no
 * ops). Idempotent: a page that already has a version is skipped, so a rerun
 * (or a run after saves began) records nothing twice.
 *
 *   bun packages/docs-server/src/seed-doc-history.ts <docs root> [--dry-run]
 *
 * Run it once per docs project on the docs host after the history-recording
 * server is deployed. The tree walk honors the project's exclude policy, so
 * excluded folders and hidden folders get no history.
 */
import { resolve } from "node:path";

import { docsFs } from "@codecaine-ai/docs-index/safe-path";
import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";

import { listDocVersionsEffect, recordDocVersionEffect } from "./doc-history";
import { collectBundlePaths, walkDocsDir } from "./docs-tree";
import { Effect, Schema } from "effect"

import { Unanswered, attempt, runFacade } from "./changesets/promise-boundary";

export const SeedDocHistoryResult = Schema.Struct({
  seeded: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  skipped: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  failed: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.Struct({ path: Schema.mutableKey(Schema.String), detail: Schema.mutableKey(Schema.String) }))))
})
export type SeedDocHistoryResult = typeof SeedDocHistoryResult.Type

const seedDocHistoryEffect = Effect.fn("seedDocHistory")(function* (
  docsRoot: string,
  options: { dryRun?: boolean | undefined; now?: Date | undefined },
) {
  const root = resolve(docsRoot);
  const fs = docsFs(root);
  const pages = collectBundlePaths(yield* attempt(() => walkDocsDir(root)));
  // A doc.json at the project root is a page too (its path is "").
  const rootPage = yield* attempt(() => fs.readFile("doc.json")).pipe(
    Effect.map(() => true),
    Effect.orElseSucceed(() => false),
  );
  if (rootPage) pages.unshift("");
  const result: SeedDocHistoryResult = { seeded: [], skipped: [], failed: [] };
  for (const page of pages) {
    const versions = yield* listDocVersionsEffect(root, page).pipe(Effect.mapError((error) => new Unanswered({ cause: error.cause ?? error })));
    if (versions.length > 0) {
      result.skipped.push(page);
      continue;
    }
    const jsonAbs = page === "" ? resolve(root, "doc.json") : resolveDocBundleJsonPath(root, page);
    if (!jsonAbs) {
      result.failed.push({ path: page, detail: "invalid docs path" });
      continue;
    }
    const seeded = yield* attempt(() => fs.readFile(jsonAbs)).pipe(
      Effect.flatMap((bytes) =>
        options.dryRun ? Effect.void : recordDocVersionEffect(root, page, bytes, { writer: "seed", ops: null, now: options.now })),
      Effect.map(() => null),
      Effect.catch((error) => {
        const cause = error._tag === "Unanswered" ? error.cause : error;
        return Effect.succeed(cause instanceof Error ? cause.message : String(cause));
      }),
    );
    if (seeded === null) result.seeded.push(page);
    else result.failed.push({ path: page, detail: seeded });
  }
  return result;
});

export async function seedDocHistory(
  docsRoot: string,
  options: { dryRun?: boolean; now?: Date } = {},
): Promise<SeedDocHistoryResult> {
  return runFacade(seedDocHistoryEffect(docsRoot, options));
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const root = args.find((arg) => !arg.startsWith("--"));
  if (!root) {
    console.error("usage: bun packages/docs-server/src/seed-doc-history.ts <docs root> [--dry-run]");
    process.exit(2);
  }
  const result = await seedDocHistory(root, { dryRun: args.includes("--dry-run") });
  console.log(JSON.stringify({ root: resolve(root), seeded: result.seeded.length, skipped: result.skipped.length, failed: result.failed }, null, 2));
  process.exit(result.failed.length > 0 ? 1 : 0);
}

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

import { listDocVersions, recordDocVersion } from "./doc-history";
import { collectBundlePaths, walkDocsDir } from "./docs-tree";
import { Schema } from "effect"

export const SeedDocHistoryResult = Schema.Struct({
  seeded: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  skipped: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  failed: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.Struct({ path: Schema.mutableKey(Schema.String), detail: Schema.mutableKey(Schema.String) }))))
})
export type SeedDocHistoryResult = typeof SeedDocHistoryResult.Type

// TODO(port:A-FN): seedDocHistory: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
export async function seedDocHistory(
  docsRoot: string,
  options: { dryRun?: boolean; now?: Date } = {},
): Promise<SeedDocHistoryResult> {
  const root = resolve(docsRoot);
  const fs = docsFs(root);
  const pages = collectBundlePaths(await walkDocsDir(root));
  // A doc.json at the project root is a page too (its path is "").
  if (await fs.readFile("doc.json").then(() => true, () => false)) pages.unshift("");
  const result: SeedDocHistoryResult = { seeded: [], skipped: [], failed: [] };
  for (const page of pages) {
    if ((await listDocVersions(root, page)).length > 0) {
      result.skipped.push(page);
      continue;
    }
    const jsonAbs = page === "" ? resolve(root, "doc.json") : resolveDocBundleJsonPath(root, page);
    if (!jsonAbs) {
      result.failed.push({ path: page, detail: "invalid docs path" });
      continue;
    }
    try {
      const bytes = await fs.readFile(jsonAbs);
      if (!options.dryRun) await recordDocVersion(root, page, bytes, { writer: "seed", ops: null, now: options.now });
      result.seeded.push(page);
    } catch (error) {
      result.failed.push({ path: page, detail: error instanceof Error ? error.message : String(error) });
    }
  }
  return result;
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

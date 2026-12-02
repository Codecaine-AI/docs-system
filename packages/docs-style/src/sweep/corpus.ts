/** Reads every page of a docs corpus into memory. A sweep never writes, so this is its only I/O. */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { validateDocDocument } from "@codecaine-ai/docs-model";
import { Data, Effect } from "effect";
import type { SweepPage } from "../types";

/** Dot folders (.changesets, .index, .drafts), installs, and page assets hold no pages. */
function skipFolder(name: string): boolean {
  return name.startsWith(".") || name === "node_modules" || name === "assets";
}

/** A page that cannot be read or is not a valid doc.json. The message names the file. */
export class CorpusError extends Data.TaggedError("CorpusError")<{ readonly message: string; readonly cause?: unknown }> {}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Every doc.json path under `dir`, depth first, in directory order. */
const walk = (dir: string): Effect.Effect<string[], CorpusError> =>
  Effect.gen(function* () {
    const entries = yield* Effect.tryPromise({
      try: () => readdir(dir, { withFileTypes: true }),
      catch: (cause) => new CorpusError({ message: messageOf(cause), cause }),
    });
    const files: string[] = [];
    for (const entry of entries) {
      if (entry.isDirectory() && !skipFolder(entry.name)) files.push(...(yield* walk(path.join(dir, entry.name))));
      else if (entry.isFile() && entry.name === "doc.json") files.push(path.join(dir, entry.name));
    }
    return files;
  });

/**
 * Every doc.json under docsRoot, sorted by path. The path is the bundle folder relative to the
 * root, with "/" separators. An unreadable or invalid page fails the load: a style pass over a
 * broken page would report on the wrong content.
 */
export const loadCorpusEffect = Effect.fn("loadCorpus")(function* (docsRoot: string) {
  const files = yield* walk(docsRoot);
  const pages = yield* Effect.forEach(files, (file) => readPage(docsRoot, file), { concurrency: "unbounded" });
  return pages.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
});

/** loadCorpusEffect as a Promise. Rejects with CorpusError. */
export async function loadCorpus(docsRoot: string): Promise<SweepPage[]> {
  return Effect.runPromise(loadCorpusEffect(docsRoot));
}

const readPage = Effect.fn("readPage")(function* (docsRoot: string, file: string) {
  const pagePath = path.relative(docsRoot, path.dirname(file)).split(path.sep).join("/");
  const parsed: unknown = yield* Effect.tryPromise({
    try: async () => JSON.parse(await readFile(file, "utf8")),
    catch: (cause) => new CorpusError({ message: `Could not read ${file}: ${messageOf(cause)}`, cause }),
  });
  const result = validateDocDocument(parsed);
  if (!result.ok) {
    const issues = result.issues.map((issue) => `${issue.path}: ${issue.message}`).join(", ");
    return yield* new CorpusError({ message: `Invalid doc.json at ${file}: ${issues}` });
  }
  const page: SweepPage = { path: pagePath, doc: result.document };
  return page;
});

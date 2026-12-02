import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, realpath, rename, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { DOC_HISTORY_DIRECTORY } from "@codecaine-ai/docs-index/paths";
import { checkDocsPath } from "@codecaine-ai/docs-index/safe-path";

import { withPathLock } from "./path-mutex";
import { Schema } from "effect"

/**
 * Page history: a durable version of each doc.json save, kept at the docs
 * project root in `.doc-history/` (the knowledge base root for the knowledge
 * base project). The format is a contract with every other doc.json writer
 * (the knowledge-system server writes the same files), so it stays small:
 *
 *   .doc-history/blobs/<hash[0..2]>/<hash>        the saved bytes, once per hash
 *   .doc-history/pages/<page path>/versions.jsonl one DocVersion per line, oldest first
 *
 * `<page path>` is the bundle path relative to the docs root ("" for a root
 * doc.json, whose records sit at `.doc-history/pages/versions.jsonl`).
 *
 * Crash-safe order (history first, then the page):
 *   1. The blob is written to a temp file, fsynced and renamed into place.
 *   2. The DocVersion line is appended and fsynced.
 *   3. Only then does the caller replace doc.json (an atomic rename).
 * A failed history write therefore fails the save before the page changes,
 * and a crash between 2 and 3 leaves a version whose bytes never went live,
 * never a live page without a version. The next save of that page sees that
 * the bytes it replaces are not the last recorded version and first records
 * them as a `recovered` version, so the chain (`prevHash`) always names the
 * bytes each save really replaced. The same check picks up a write by a
 * writer that kept no history. The reverse order (page, then history) cannot
 * honor "a failed history write fails the save": the page would already be live.
 * A torn last line (a crash during step 2) is skipped on read, and the next
 * append starts on a new line.
 */

export { DOC_HISTORY_DIRECTORY };

export const DocVersion = Schema.Struct({
  /** Page bundle path, relative to the docs project root. */
  path: Schema.mutableKey(Schema.String),
  /** SHA-256 (hex) of the saved doc.json bytes; names the stored copy. */
  hash: Schema.mutableKey(Schema.String),
  /** Save time, ISO 8601 UTC. */
  at: Schema.mutableKey(Schema.String),
  /** Who saved: `task <id>`, a route, `seed`, `recovered`, `restore`, `changeset <id>`. */
  writer: Schema.mutableKey(Schema.String),
  /** The block ops of the save; null for a whole-file write. */
  ops: Schema.mutableKey(Schema.NullOr(Schema.mutable(Schema.Array(Schema.Unknown)))),
  /** Hash of the version before this save; null for the first version. */
  prevHash: Schema.mutableKey(Schema.NullOr(Schema.String))
})
export type DocVersion = typeof DocVersion.Type

/** Thrown when the history cannot be written. The save it guards must fail. */
export class DocHistoryWriteError extends Error {
  readonly status = 500;
  constructor(readonly pagePath: string, cause: unknown) {
    super(`Could not record the page history of ${pagePath || "(root page)"}: ${cause instanceof Error ? cause.message : String(cause)}. The save was not applied.`);
    this.name = "DocHistoryWriteError";
  }
}

export function isDocHistoryWriteError(error: unknown): error is DocHistoryWriteError {
  return error instanceof DocHistoryWriteError;
}

const writerContext = new AsyncLocalStorage<string>();

/** Runs `fn` with `writer` as the writer of every version it records (a docs task, a route, `seed`). */
export function withDocWriter<T>(writer: string, fn: () => Promise<T>): Promise<T> {
  return writerContext.run(writer, fn);
}

/** The writer of the current call, else `fallback`. */
export function currentDocWriter(fallback = "docs-server"): string {
  return writerContext.getStore() ?? fallback;
}

export function sha256Hex(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const HASH = /^[0-9a-f]{64}$/;

function historyRoot(docsRoot: string): string {
  return join(resolve(docsRoot), DOC_HISTORY_DIRECTORY);
}

export function docVersionBlobAbs(docsRoot: string, hash: string): string | null {
  if (!HASH.test(hash)) return null;
  return join(historyRoot(docsRoot), "blobs", hash.slice(0, 2), hash);
}

/** A page path as the history names it: `/`-separated, no leading or trailing slash, no `.` or `..`. Null when unsafe. */
export function normalizeHistoryPagePath(path: string): string | null {
  const parts = path.replaceAll("\\", "/").split("/").filter((part) => part !== "" && part !== ".");
  if (parts.some((part) => part === ".." || part.includes("\0"))) return null;
  return parts.join("/");
}

function versionsFileAbs(docsRoot: string, pagePath: string): string {
  return join(historyRoot(docsRoot), "pages", ...(pagePath ? pagePath.split("/") : []), "versions.jsonl");
}

/**
 * The page path of a doc.json file (absolute, or relative to the docs root):
 * `<bundle>/doc.json` -> `<bundle>`, `doc.json` -> "", `<name>.doc.json` ->
 * `<name>.doc`. Null for any other file, or one outside the docs root.
 */
export function docPagePathOfFile(docsRoot: string, file: string): string | null {
  const root = resolve(docsRoot);
  const abs = isAbsolute(file) ? resolve(file) : resolve(root, file);
  const rel = relative(root, abs);
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return null;
  const posix = rel.split(sep).join("/");
  const lower = posix.toLowerCase();
  let page: string;
  if (lower === "doc.json") page = "";
  else if (lower.endsWith("/doc.json")) page = posix.slice(0, -"/doc.json".length);
  else if (lower.endsWith(".doc.json")) page = posix.slice(0, -".json".length);
  else return null;
  // Assets are never pages, and nothing in a hidden folder is (.doc-history, .changesets journals and backups).
  if (posix.split("/").some((part) => part === "assets" || part.startsWith("."))) return null;
  return normalizeHistoryPagePath(page);
}

// TODO(port:A-FN): confineHistoryPath: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * The history is written with plain fs calls, not through the docs-root chokepoint (which refuses .doc-history as
 * excluded). So every history path is confined here: no component from `<root>/.doc-history` down to the target may
 * be a symbolic link, and the real path of the deepest existing folder must stay inside the real history folder.
 * Files open with O_NOFOLLOW. A planted link (in .doc-history, a page folder or a blob) is refused, never followed.
 */
async function confineHistoryPath(docsRoot: string, target: string): Promise<void> {
  const history = join(resolve(docsRoot), DOC_HISTORY_DIRECTORY);
  const rel = relative(history, target);
  if (rel.startsWith("..") || isAbsolute(rel)) throw new Error(`history path outside ${DOC_HISTORY_DIRECTORY}: ${target}`);
  let current = history;
  let deepest = resolve(docsRoot);
  for (const part of ["", ...rel.split(sep).filter(Boolean)]) {
    if (part) current = join(current, part);
    const info = await lstat(current).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return null;
      throw error;
    });
    if (!info) break;
    if (info.isSymbolicLink()) throw new Error(`refusing a symbolic link in the page history: ${relative(resolve(docsRoot), current)}`);
    if (info.isDirectory()) deepest = current;
  }
  const realRoot = await realpath(resolve(docsRoot));
  const realDeepest = await realpath(deepest);
  const realHistory = join(realRoot, DOC_HISTORY_DIRECTORY);
  if (realDeepest !== realRoot && realDeepest !== realHistory && !realDeepest.startsWith(`${realHistory}${sep}`)) {
    throw new Error(`the page history leads outside the docs root: ${relative(resolve(docsRoot), deepest)}`);
  }
}

const WRITE_FLAGS = {
  wx: constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
  a: constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW,
} as const;

// TODO(port:A-FN): readNoFollow: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function readNoFollow(abs: string): Promise<Buffer> {
  const handle = await open(abs, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}

// TODO(port:A-FN): syncedWrite: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function syncedWrite(abs: string, bytes: string | Uint8Array, flag: "wx" | "a"): Promise<void> {
  const handle = await open(abs, WRITE_FLAGS[flag], 0o644);
  try {
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
}

// TODO(port:A-FN): writeBlob: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Writes the blob for `bytes` once. A blob already there (same hash, same bytes) is kept. */
async function writeBlob(docsRoot: string, hash: string, bytes: string | Uint8Array): Promise<void> {
  const abs = docVersionBlobAbs(docsRoot, hash)!;
  await confineHistoryPath(docsRoot, abs);
  if (await lstat(abs).then((info) => info.isFile(), () => false)) return;
  await mkdir(dirname(abs), { recursive: true });
  await confineHistoryPath(docsRoot, abs);
  const temp = `${abs}.tmp-${randomUUID()}`;
  try {
    await syncedWrite(temp, bytes, "wx");
    await rename(temp, abs);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    throw error;
  }
}

/** Parses versions.jsonl. A line that is not a DocVersion (a torn last append) is skipped. */
function parseVersions(text: string): DocVersion[] {
  const versions: DocVersion[] = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try {
      const value = JSON.parse(line) as Partial<DocVersion>;
      if (
        typeof value.path === "string" &&
        typeof value.hash === "string" && HASH.test(value.hash) &&
        typeof value.at === "string" &&
        typeof value.writer === "string" &&
        (value.ops === null || Array.isArray(value.ops)) &&
        (value.prevHash === null || typeof value.prevHash === "string")
      ) {
        versions.push(value as DocVersion);
      }
    } catch {
      // A torn line: the save it belonged to never returned success.
    }
  }
  return versions;
}

// TODO(port:A-FN): readVersionsText: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function readVersionsText(docsRoot: string, abs: string): Promise<string> {
  await confineHistoryPath(docsRoot, abs);
  try {
    return (await readNoFollow(abs)).toString("utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
}

// TODO(port:A-FN): listDocVersions: it uses `readVersionsText` where the rule cannot yield an Effect, and a runner must not run inside an Effect
/** The versions of one page, oldest first. [] when it has none. */
export async function listDocVersions(docsRoot: string, pagePath: string): Promise<DocVersion[]> {
  const page = normalizeHistoryPagePath(pagePath);
  if (page === null) return [];
  return parseVersions(await readVersionsText(docsRoot, versionsFileAbs(docsRoot, page)));
}

// TODO(port:A-FN): readDocVersionBytes: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** The stored bytes of a version, or null when the history has no blob for `hash`. */
export async function readDocVersionBytes(docsRoot: string, hash: string): Promise<Buffer | null> {
  const abs = docVersionBlobAbs(docsRoot, hash);
  if (!abs) return null;
  try {
    // A refused path (a planted link) reads as no stored bytes: nothing outside the history is ever read.
    await confineHistoryPath(docsRoot, abs);
    return await readNoFollow(abs);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ELOOP" || code === undefined) return null;
    throw error;
  }
}

// TODO(port:S-STRUCT) RecordDocVersionMeta stays a TypeScript type: it uses the type Uint8Array, which has no Schema here.
export type RecordDocVersionMeta = {
  /** Default: the current writer (withDocWriter), else "docs-server". */
  writer?: string;
  /** The block ops of the save; null (default) for a whole-file write. */
  ops?: unknown[] | null;
  /**
   * The bytes this save replaces: null for a new page, undefined when the
   * caller does not know them. When they are not the last recorded version,
   * they are recorded first as a `recovered` version.
   */
  previous?: string | Uint8Array | null;
  /** The time of the save (tests and the seed may pin it). */
  now?: Date;
};

// TODO(port:A-FN): recordDocVersion: it returns `withPathLock(file, async () => { try { const ...`, which may be a Promise
/**
 * Records one version of `pagePath` with the bytes about to be saved, durably,
 * BEFORE the caller writes the page (see the order above). Throws
 * DocHistoryWriteError when the history cannot be written; the caller must
 * then fail its save, and logs the reason.
 */
export async function recordDocVersion(
  docsRoot: string,
  pagePath: string,
  bytes: string | Uint8Array,
  meta: RecordDocVersionMeta = {},
): Promise<DocVersion> {
  const page = normalizeHistoryPagePath(pagePath);
  if (page === null) throw new DocHistoryWriteError(pagePath, new Error("unsafe page path"));
  const file = versionsFileAbs(docsRoot, page);
  // TODO(port:A-CALLBACK): withPathLock callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  return withPathLock(file, async () => {
    try {
      const text = await readVersionsText(docsRoot, file);
      const versions = parseVersions(text);
      let last = versions.at(-1)?.hash ?? null;
      const at = (meta.now ?? new Date()).toISOString();
      const lines: DocVersion[] = [];
      if (meta.previous !== undefined && meta.previous !== null) {
        const previousHash = sha256Hex(meta.previous);
        if (previousHash !== last) {
          // The live bytes are not the last version: a cut save, or a writer that kept no history.
          await writeBlob(docsRoot, previousHash, meta.previous);
          lines.push({ path: page, hash: previousHash, at, writer: "recovered", ops: null, prevHash: last });
          last = previousHash;
        }
      }
      const hash = sha256Hex(bytes);
      await writeBlob(docsRoot, hash, bytes);
      const version: DocVersion = {
        path: page,
        hash,
        at,
        writer: meta.writer ?? currentDocWriter(),
        ops: meta.ops ?? null,
        prevHash: last,
      };
      lines.push(version);
      await mkdir(dirname(file), { recursive: true });
      await confineHistoryPath(docsRoot, file);
      // A torn last line from a crash: the new line starts on its own line.
      const lead = text.length > 0 && !text.endsWith("\n") ? "\n" : "";
      await syncedWrite(file, lead + lines.map((line) => `${JSON.stringify(line)}\n`).join(""), "a");
      return version;
    } catch (error) {
      const failure = new DocHistoryWriteError(page, error);
      console.error(`[docs-history] ${failure.message}`);
      throw failure;
    }
  });
}

// TODO(port:A-FN): recordDocFileVersion: it returns `recordDocVersion(docsRoot, page, bytes, meta)`, which may be a Promise
/**
 * Records a version when `file` is a doc.json page, before the caller writes
 * it. A no-op for any other file (sidecars, assets, journals).
 */
export async function recordDocFileVersion(
  docsRoot: string,
  file: string,
  bytes: string | Uint8Array,
  meta: RecordDocVersionMeta = {},
): Promise<DocVersion | null> {
  const page = docPagePathOfFile(docsRoot, file);
  if (page === null) return null;
  return recordDocVersion(docsRoot, page, bytes, meta);
}

// TODO(port:A-FN): recordMovedPages: it awaits inside the operand of another await
/**
 * Before a move: records each doc.json page under `fromRel` (a bundle folder
 * or a flat `*.doc.json`) as a version at its destination under `toRel`, with
 * its current bytes and no ops. History first, then the rename, as for a save.
 */
export async function recordMovedPages(
  docsRoot: string,
  fromRel: string,
  toRel: string,
  meta: Omit<RecordDocVersionMeta, "previous" | "ops"> = {},
): Promise<number> {
  const root = resolve(docsRoot);
  const from = resolve(root, fromRel);
  const to = resolve(root, toRel);
  const files: string[] = [];
  // TODO(port:A-CALLBACK): walk: it uses `walk` where the rule cannot yield an Effect, and a runner must not run inside an Effect
  const walk = async (abs: string): Promise<void> => {
    const info = await lstat(abs).catch(() => null);
    if (!info || info.isSymbolicLink()) return;
    if (info.isFile()) {
      const name = abs.toLowerCase();
      if (name.endsWith(`${sep}doc.json`) || name.endsWith(".doc.json")) files.push(abs);
      return;
    }
    if (!info.isDirectory()) return;
    for (const name of await readdir(abs)) {
      if (name.startsWith(".") || name === "node_modules") continue;
      await walk(join(abs, name));
    }
  };
  await walk(from);
  let recorded = 0;
  for (const file of files) {
    const destination = join(to, relative(from, file));
    // Guarded like every docs read: a page excluded from the project (at its source or its destination), or one
    // reached through a link, never gets its bytes copied into the history.
    // The source must be readable through the chokepoint too: one outside the root (lexically or on disk) is refused.
    if (!checkDocsPath(root, file, "read").ok) continue;
    if (!checkDocsPath(root, destination, "read").ok) continue;
    if (await recordDocFileVersion(root, destination, await readFile(file), meta)) recorded += 1;
  }
  return recorded;
}

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, readFile, realpath, rename, unlink } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

import { DOC_HISTORY_DIRECTORY } from "@codecaine-ai/docs-index/paths";
import { checkDocsPath } from "@codecaine-ai/docs-index/safe-path";

import { withPathLock } from "./path-mutex";
import { Console, Data, Effect, Schema } from "effect"

import { invariant } from "./lib/invariant";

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

/** The history cannot be written. The save it guards must fail. */
export class DocHistoryWriteError extends Data.TaggedError("DocHistoryWriteError")<{
  readonly pagePath: string;
  readonly message: string;
}> {
  readonly status = 500;
  constructor(pagePath: string, cause: unknown) {
    super({
      pagePath,
      message: `Could not record the page history of ${pagePath || "(root page)"}: ${messageOf(cause)}. The save was not applied.`,
    });
  }
}

export function isDocHistoryWriteError(error: unknown): error is DocHistoryWriteError {
  return error instanceof DocHistoryWriteError;
}

/** A filesystem call of the page history failed. `cause` is the Node error, `message` its message. */
class HistoryIoError extends Data.TaggedError("HistoryIoError")<{ readonly cause: unknown; readonly message: string }> {
  get code(): string | undefined {
    return (this.cause as NodeJS.ErrnoException | null)?.code;
  }
}

/** A history path that is a symbolic link, or that leads outside the history folder or the docs root. */
class HistoryPathRefused extends Data.TaggedError("HistoryPathRefused")<{ readonly message: string }> {}

function messageOf(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

const tryIo = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new HistoryIoError({ cause, message: messageOf(cause) }) });

/** Runs one history operation for a Promise caller: a failed filesystem call rejects with its Node error, as before the port. */
const runHistory = <A, E>(effect: Effect.Effect<A, E | HistoryIoError>): Promise<A> =>
  Effect.runPromise(effect.pipe(Effect.catchIf((error): error is HistoryIoError => error instanceof HistoryIoError, (error) => Effect.die(error.cause))));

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

/**
 * The history is written with plain fs calls, not through the docs-root chokepoint (which refuses .doc-history as
 * excluded). So every history path is confined here: no component from `<root>/.doc-history` down to the target may
 * be a symbolic link, and the real path of the deepest existing folder must stay inside the real history folder.
 * Files open with O_NOFOLLOW. A planted link (in .doc-history, a page folder or a blob) is refused, never followed.
 */
const confineHistoryPath = Effect.fnUntraced(function* (docsRoot: string, target: string) {
  const history = join(resolve(docsRoot), DOC_HISTORY_DIRECTORY);
  const rel = relative(history, target);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    return yield* new HistoryPathRefused({ message: `history path outside ${DOC_HISTORY_DIRECTORY}: ${target}` });
  }
  let current = history;
  let deepest = resolve(docsRoot);
  for (const part of ["", ...rel.split(sep).filter(Boolean)]) {
    if (part) current = join(current, part);
    const at = current;
    const info = yield* tryIo(() => lstat(at)).pipe(
      Effect.catchTag("HistoryIoError", (error) => (error.code === "ENOENT" ? Effect.succeed(null) : Effect.fail(error))),
    );
    if (!info) break;
    if (info.isSymbolicLink()) {
      return yield* new HistoryPathRefused({ message: `refusing a symbolic link in the page history: ${relative(resolve(docsRoot), current)}` });
    }
    if (info.isDirectory()) deepest = current;
  }
  const realRoot = yield* tryIo(() => realpath(resolve(docsRoot)));
  const realDeepest = yield* tryIo(() => realpath(deepest));
  const realHistory = join(realRoot, DOC_HISTORY_DIRECTORY);
  if (realDeepest !== realRoot && realDeepest !== realHistory && !realDeepest.startsWith(`${realHistory}${sep}`)) {
    return yield* new HistoryPathRefused({ message: `the page history leads outside the docs root: ${relative(resolve(docsRoot), deepest)}` });
  }
});

const WRITE_FLAGS = {
  wx: constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
  a: constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW,
} as const;

function readNoFollow(abs: string): Effect.Effect<Buffer, HistoryIoError> {
  return Effect.acquireUseRelease(
    tryIo(() => open(abs, constants.O_RDONLY | constants.O_NOFOLLOW)),
    (handle) => tryIo(() => handle.readFile()),
    (handle) => Effect.promise(() => handle.close()),
  );
}

function syncedWrite(abs: string, bytes: string | Uint8Array, flag: "wx" | "a"): Effect.Effect<void, HistoryIoError> {
  return Effect.acquireUseRelease(
    tryIo(() => open(abs, WRITE_FLAGS[flag], 0o644)),
    (handle) => tryIo(async () => {
      await handle.writeFile(bytes);
      await handle.sync();
    }),
    (handle) => Effect.promise(() => handle.close()),
  );
}

/** Writes the blob for `bytes` once. A blob already there (same hash, same bytes) is kept. */
const writeBlob = Effect.fnUntraced(function* (docsRoot: string, hash: string, bytes: string | Uint8Array) {
  const abs = docVersionBlobAbs(docsRoot, hash);
  invariant(abs !== null, `a blob hash is a sha256 hex digest: ${hash}`);
  yield* confineHistoryPath(docsRoot, abs);
  const present = yield* tryIo(() => lstat(abs)).pipe(
    Effect.map((info) => info.isFile()),
    Effect.orElseSucceed(() => false),
  );
  if (present) return;
  yield* tryIo(() => mkdir(dirname(abs), { recursive: true }));
  yield* confineHistoryPath(docsRoot, abs);
  const temp = `${abs}.tmp-${randomUUID()}`;
  yield* syncedWrite(temp, bytes, "wx").pipe(
    Effect.andThen(tryIo(() => rename(temp, abs))),
    Effect.tapError(() => Effect.ignore(tryIo(() => unlink(temp)))),
  );
});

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

const readVersionsText = Effect.fnUntraced(function* (docsRoot: string, abs: string) {
  yield* confineHistoryPath(docsRoot, abs);
  return yield* readNoFollow(abs).pipe(
    Effect.map((bytes) => bytes.toString("utf8")),
    Effect.catchTag("HistoryIoError", (error) => (error.code === "ENOENT" ? Effect.succeed("") : Effect.fail(error))),
  );
});

/** The versions of one page, oldest first. [] when it has none. Fails when the history cannot be read. */
export const listDocVersionsEffect = Effect.fn("listDocVersions")(function* (docsRoot: string, pagePath: string) {
  const page = normalizeHistoryPagePath(pagePath);
  if (page === null) return [];
  return parseVersions(yield* readVersionsText(docsRoot, versionsFileAbs(docsRoot, page)));
});

/** The versions of one page, oldest first. [] when it has none. */
export async function listDocVersions(docsRoot: string, pagePath: string): Promise<DocVersion[]> {
  return runHistory(listDocVersionsEffect(docsRoot, pagePath));
}

/** The stored bytes of a version, or null when the history has no blob for `hash`. */
export const readDocVersionBytesEffect = Effect.fn("readDocVersionBytes")(function* (docsRoot: string, hash: string) {
  const abs = docVersionBlobAbs(docsRoot, hash);
  if (!abs) return null;
  // A refused path (a planted link) reads as no stored bytes: nothing outside the history is ever read.
  return yield* confineHistoryPath(docsRoot, abs).pipe(
    Effect.andThen(readNoFollow(abs)),
    Effect.catchTag("HistoryPathRefused", () => Effect.succeed(null)),
    Effect.catchTag("HistoryIoError", (error) =>
      error.code === "ENOENT" || error.code === "ELOOP" || error.code === undefined ? Effect.succeed(null) : Effect.fail(error)),
  );
});

/** The stored bytes of a version, or null when the history has no blob for `hash`. */
export async function readDocVersionBytes(docsRoot: string, hash: string): Promise<Buffer | null> {
  return runHistory(readDocVersionBytesEffect(docsRoot, hash));
}

// Port note (S-STRUCT): RecordDocVersionMeta stays a TypeScript type: it uses the type Uint8Array, which has no Schema here.
export type RecordDocVersionMeta = {
  /** Default: the current writer (withDocWriter), else "docs-server". */
  writer?: string | undefined;
  /** The block ops of the save; null (default) for a whole-file write. */
  ops?: unknown[] | null | undefined;
  /**
   * The bytes this save replaces: null for a new page, undefined when the
   * caller does not know them. When they are not the last recorded version,
   * they are recorded first as a `recovered` version.
   */
  previous?: string | Uint8Array | null | undefined;
  /** The time of the save (tests and the seed may pin it). */
  now?: Date | undefined;
};

/** The locked part of recordDocVersion: read the chain, write the blobs, append the lines. */
const appendDocVersion = Effect.fnUntraced(function* (
  docsRoot: string,
  page: string,
  file: string,
  bytes: string | Uint8Array,
  meta: RecordDocVersionMeta,
  writer: string,
) {
  const text = yield* readVersionsText(docsRoot, file);
  const versions = parseVersions(text);
  let last = versions.at(-1)?.hash ?? null;
  const at = (meta.now ?? new Date()).toISOString();
  const lines: DocVersion[] = [];
  if (meta.previous !== undefined && meta.previous !== null) {
    const previousHash = sha256Hex(meta.previous);
    if (previousHash !== last) {
      // The live bytes are not the last version: a cut save, or a writer that kept no history.
      yield* writeBlob(docsRoot, previousHash, meta.previous);
      lines.push({ path: page, hash: previousHash, at, writer: "recovered", ops: null, prevHash: last });
      last = previousHash;
    }
  }
  const hash = sha256Hex(bytes);
  yield* writeBlob(docsRoot, hash, bytes);
  const version: DocVersion = {
    path: page,
    hash,
    at,
    writer,
    ops: meta.ops ?? null,
    prevHash: last,
  };
  lines.push(version);
  yield* tryIo(() => mkdir(dirname(file), { recursive: true }));
  yield* confineHistoryPath(docsRoot, file);
  // A torn last line from a crash: the new line starts on its own line.
  const lead = text.length > 0 && !text.endsWith("\n") ? "\n" : "";
  yield* syncedWrite(file, lead + lines.map((line) => `${JSON.stringify(line)}\n`).join(""), "a");
  return version;
}, (effect, _docsRoot, page) =>
  effect.pipe(
    Effect.mapError((error) => new DocHistoryWriteError(page, error)),
    Effect.tapError((failure) => Console.error(`[docs-history] ${failure.message}`)),
  ));

/** Runs the locked append under the Promise path mutex of `file`: the one place the append's Effect runs. */
function appendUnderLock<A, E>(file: string, append: Effect.Effect<A, E>): Promise<A> {
  return withPathLock(file, () => Effect.runPromise(append));
}

/**
 * Records one version of `pagePath` with the bytes about to be saved, durably,
 * BEFORE the caller writes the page (see the order above). Fails with
 * DocHistoryWriteError when the history cannot be written; the caller must
 * then fail its save, and logs the reason.
 */
export const recordDocVersionEffect = Effect.fn("recordDocVersion")(function* (
  docsRoot: string,
  pagePath: string,
  bytes: string | Uint8Array,
  meta: RecordDocVersionMeta = {},
): Effect.fn.Return<DocVersion, DocHistoryWriteError> {
  const page = normalizeHistoryPagePath(pagePath);
  if (page === null) return yield* new DocHistoryWriteError(pagePath, "unsafe page path");
  const file = versionsFileAbs(docsRoot, page);
  const writer = meta.writer ?? currentDocWriter();
  return yield* Effect.tryPromise({
    try: () => appendUnderLock(file, appendDocVersion(docsRoot, page, file, bytes, meta, writer)),
    catch: (error) => (isDocHistoryWriteError(error) ? error : new DocHistoryWriteError(page, error)),
  });
});

/**
 * Records one version of `pagePath` with the bytes about to be saved, durably,
 * BEFORE the caller writes the page (see the order above). Rejects with
 * DocHistoryWriteError when the history cannot be written; the caller must
 * then fail its save, and logs the reason.
 */
export async function recordDocVersion(
  docsRoot: string,
  pagePath: string,
  bytes: string | Uint8Array,
  meta: RecordDocVersionMeta = {},
): Promise<DocVersion> {
  // One runner: the locked append runs once under the lock, with no outer fiber around it.
  const page = normalizeHistoryPagePath(pagePath);
  if (page === null) return Effect.runPromise(recordDocVersionEffect(docsRoot, pagePath, bytes, meta));
  const file = versionsFileAbs(docsRoot, page);
  return appendUnderLock(file, appendDocVersion(docsRoot, page, file, bytes, meta, meta.writer ?? currentDocWriter()));
}

/**
 * Records a version when `file` is a doc.json page, before the caller writes
 * it. A no-op for any other file (sidecars, assets, journals).
 */
export const recordDocFileVersionEffect = Effect.fn("recordDocFileVersion")(function* (
  docsRoot: string,
  file: string,
  bytes: string | Uint8Array,
  meta: RecordDocVersionMeta = {},
) {
  const page = docPagePathOfFile(docsRoot, file);
  if (page === null) return null;
  return yield* recordDocVersionEffect(docsRoot, page, bytes, meta);
});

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
  return Effect.runPromise(recordDocFileVersionEffect(docsRoot, file, bytes, meta));
}

/** Every doc.json page file under `abs` (a bundle folder or a flat `*.doc.json`), in walk order. Links are not followed. */
const collectPageFiles = (abs: string, files: string[]): Effect.Effect<void, HistoryIoError> =>
  Effect.gen(function* () {
    const info = yield* tryIo(() => lstat(abs)).pipe(Effect.orElseSucceed(() => null));
    if (!info || info.isSymbolicLink()) return;
    if (info.isFile()) {
      const name = abs.toLowerCase();
      if (name.endsWith(`${sep}doc.json`) || name.endsWith(".doc.json")) files.push(abs);
      return;
    }
    if (!info.isDirectory()) return;
    for (const name of yield* tryIo(() => readdir(abs))) {
      if (name.startsWith(".") || name === "node_modules") continue;
      yield* collectPageFiles(join(abs, name), files);
    }
  });

/**
 * Before a move: records each doc.json page under `fromRel` (a bundle folder
 * or a flat `*.doc.json`) as a version at its destination under `toRel`, with
 * its current bytes and no ops. History first, then the rename, as for a save.
 */
export const recordMovedPagesEffect = Effect.fn("recordMovedPages")(function* (
  docsRoot: string,
  fromRel: string,
  toRel: string,
  meta: Omit<RecordDocVersionMeta, "previous" | "ops"> = {},
) {
  const root = resolve(docsRoot);
  const from = resolve(root, fromRel);
  const to = resolve(root, toRel);
  const files: string[] = [];
  yield* collectPageFiles(from, files);
  let recorded = 0;
  for (const file of files) {
    const destination = join(to, relative(from, file));
    // Guarded like every docs read: a page excluded from the project (at its source or its destination), or one
    // reached through a link, never gets its bytes copied into the history.
    // The source must be readable through the chokepoint too: one outside the root (lexically or on disk) is refused.
    if (!checkDocsPath(root, file, "read").ok) continue;
    if (!checkDocsPath(root, destination, "read").ok) continue;
    const bytes = yield* tryIo(() => readFile(file));
    if (yield* recordDocFileVersionEffect(root, destination, bytes, meta)) recorded += 1;
  }
  return recorded;
});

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
  return runHistory(recordMovedPagesEffect(docsRoot, fromRel, toRel, meta));
}

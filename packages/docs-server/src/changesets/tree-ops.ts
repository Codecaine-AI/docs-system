import { createHash, randomUUID } from "node:crypto";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

import type { MoveDocFailure, MoveDocResult } from "@codecaine-ai/docs-index/move-doc";
import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import {
  checkDocsPath,
  docsFs,
  isDocsPathRefusal,
  type DocsFs,
  type DocsPreflightTarget,
} from "@codecaine-ai/docs-index/safe-path";
import { guardWholeFolderOperation } from "@codecaine-ai/docs-index/subtree-guard";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { serializeDocDocument } from "@codecaine-ai/docs-model/doc-schema";

import { reindexSourcesBestEffort } from "../backlinks-cache";
import { moveDocWithRewrites } from "../move-doc-with-rewrites";
import { recordDocFileVersion } from "../doc-history";
import { invariant } from "../lib/invariant";
import type { DocChangeSetTreeOp } from "./changesets-sidecar";
import { Cause, Effect, Schema } from "effect"

import { attempt, errnoCode, originalError, type Unanswered } from "./promise-boundary";

// Port note (S-STRUCT): DeletedBundleFile stays a TypeScript type: it uses the type Uint8Array, which has no Schema here.
/** One byte-for-byte file captured before a bundle deletion. */
export type DeletedBundleFile = {
  relativePath: string;
  bytes: Uint8Array;
};

// Port note (S-ALIAS): TreeOpInverse stays a TypeScript type: it uses DeletedBundleFile, which stays a TypeScript type.
/**
 * Inverses are deliberately filesystem-level descriptors held in the
 * process-local patch ledger for change-set undo and rollback. Durable
 * recovery evidence lives on disk beside them: a deleted bundle is moved, not
 * removed, into `.changesets/tree-journal/<id>/deleted` with a manifest of
 * its file hashes, and a create only ever adds `doc.json` (the change-set
 * record names it).
 *
 * Every filesystem access goes through the docs-root chokepoint
 * (@codecaine-ai/docs-index/safe-path). Each operation and each inverse
 * preflights every target it will create, write, remove or rename (canonical
 * location inside the served root, outside every governing excluded path)
 * before its first change; the guarded operations check again at each
 * system call.
 */
export type TreeOpInverse =
  | {
      kind: "restore-created-doc";
      docPath: string;
      directoryExisted: boolean;
      directories: string[];
      files: DeletedBundleFile[];
      createdParentDirectories: string[];
      /** sha256 of the doc.json bytes the create wrote; undo refuses once they changed. */
      createdDocSha256: string;
      /** Record files (entity.json, ...) already in the folder; undo never touches them. */
      recordFiles: string[];
    }
  | {
      kind: "restore-doc";
      docPath: string;
      directories: string[];
      files: DeletedBundleFile[];
      /** Docs-root-relative durable journal holding the deleted folder and its manifest. */
      journal?: string;
    }
  | {
      kind: "move-doc";
      from: string;
      to: string;
      createdParentDirectories: string[];
    };

// Port note (S-STRUCT): TreeOpError stays a TypeScript type: it uses the imported type MoveDocFailure.
type TreeOpError = {
  ok: false;
  status: number;
  detail: string;
  failures?: MoveDocFailure[];
};

// Port note (S-ALIAS): CreateDocBundleResult stays a TypeScript type: it uses the imported type DocDocument.
export type CreateDocBundleResult =
  | {
      ok: true;
      docPath: string;
      document: DocDocument;
      inverse: Extract<TreeOpInverse, { kind: "restore-created-doc" }>;
    }
  | TreeOpError;

// Port note (S-ALIAS): DeleteDocBundleResult stays a TypeScript type: it uses the generic type `Extract<TreeOpInverse, { kind: "restore-doc" }>`.
export type DeleteDocBundleResult =
  | {
      ok: true;
      docPath: string;
      inverse: Extract<TreeOpInverse, { kind: "restore-doc" }>;
    }
  | TreeOpError;

// Port note (S-ALIAS): MoveDocTreeBundleResult stays a TypeScript type: it uses the imported type MoveDocFailure.
export type MoveDocTreeBundleResult =
  | {
      ok: true;
      moved: { fromPath: string; toPath: string };
      rewrittenSources: string[];
      failures: MoveDocFailure[];
      inverse: Extract<TreeOpInverse, { kind: "move-doc" }>;
    }
  | TreeOpError;

// Port note (S-ALIAS): ExecuteTreeOpResult stays a TypeScript type: it uses CreateDocBundleResult, which stays a TypeScript type.
export type ExecuteTreeOpResult =
  | CreateDocBundleResult
  | DeleteDocBundleResult
  | MoveDocTreeBundleResult;

// Port note (S-ALIAS): ReplayTreeOpInverseResult stays a TypeScript type: it uses the imported type MoveDocFailure.
export type ReplayTreeOpInverseResult =
  | { ok: true; failures?: MoveDocFailure[] }
  | TreeOpError;

/** Deterministic minimal document shared by split staging and create-doc accept. */
export function createEmptyDocDocument(docPath: string, title: string): DocDocument {
  return {
    schemaVersion: 1,
    id: `doc-${createHash("sha256").update(docPath).digest("hex").slice(0, 32)}`,
    title,
    root: "root",
    blocks: {
      root: {
        id: "root",
        type: "paragraph",
        props: {},
        children: [],
      },
    },
  };
}

/**
 * Base-shapes record files a doc may be created beside. create-doc accepts a
 * folder that holds only these (and proposals.json); the record file is never
 * captured, rewritten or removed, by the create or by its undo.
 */
export const DOC_BESIDE_RECORD_FILES: ReadonlySet<string> = new Set([
  "entity.json",
  "session.json",
  "project.json",
  "source.json",
  "reference.json",
  "task.json",
]);

/** A bundle-relative path naming a top-level record file. */
function isBesideRecordFile(relativePath: string): boolean {
  return !relativePath.includes("/") && DOC_BESIDE_RECORD_FILES.has(relativePath);
}

/**
 * A 403 when the chokepoint refuses `docPath`: the project's `exclude` globs
 * match it (lexically or at its canonical location), or a symbolic link
 * carries it out of the docs root.
 */
function excludedPathError(docsRoot: string, docPath: string): TreeOpError | null {
  const checked = checkDocsPath(docsRoot, docPath, "read");
  if (checked.ok || checked.status !== 403) return null;
  return { ok: false, status: 403, detail: checked.detail };
}

/** A refusal before any change when the chokepoint refuses one of `targets`. */
function preflightError(fs: DocsFs, targets: DocsPreflightTarget[]): TreeOpError | null {
  const preflight = fs.preflight(targets);
  return preflight.ok ? null : { ok: false, status: preflight.status, detail: preflight.detail };
}

/** A refused system call as a tree-op error. */
function refusalError(error: { status: number; message: string }): TreeOpError {
  return { ok: false, status: error.status, detail: error.message };
}

/**
 * The catch-all of one tree-op step: a refused system call answers its refusal, any other failure (a defect
 * included) a 500 whose detail starts with `prefix`.
 */
const answerFailure = (prefix: string) => (cause: Cause.Cause<unknown>): Effect.Effect<TreeOpError> => {
  const error = originalError(Cause.squash(cause));
  if (isDocsPathRefusal(error)) return Effect.succeed(refusalError(error));
  return Effect.succeed({ ok: false, status: 500, detail: `${prefix}: ${errorDetail(error)}` });
};

const ResolvedBundlePath = Schema.Struct({
  docPath: Schema.mutableKey(Schema.String),
  bundleAbs: Schema.mutableKey(Schema.String),
  jsonAbs: Schema.mutableKey(Schema.String)
})
type ResolvedBundlePath = typeof ResolvedBundlePath.Type

/**
 * Resolve only directory-style bundles. Standalone `*.doc.json` files and
 * the docs root itself are intentionally excluded: a tree op must never
 * remove or restore the whole corpus directory.
 */
function resolveBundlePath(docsRoot: string, docPath: string): ResolvedBundlePath | null {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, docPath);
  if (!jsonAbs || basename(jsonAbs).toLowerCase() !== "doc.json") return null;

  const rootAbs = resolve(docsRoot);
  const bundleAbs = resolve(dirname(jsonAbs));
  if (bundleAbs === rootAbs || !bundleAbs.startsWith(`${rootAbs}${sep}`)) return null;

  return {
    docPath: relative(rootAbs, bundleAbs).split(sep).join("/"),
    bundleAbs,
    jsonAbs: resolve(jsonAbs),
  };
}

/** lstat existence through the chokepoint; a refused target fails. */
const pathExists = (fs: DocsFs, absPath: string): Effect.Effect<boolean, Unanswered> =>
  attempt(() => fs.lstat(absPath)).pipe(
    Effect.as(true),
    Effect.catchTag("Unanswered", (error) =>
      errnoCode(error) === "ENOENT" || errnoCode(error) === "ENOTDIR" ? Effect.succeed(false) : Effect.fail(error)),
  );

/** Records absent ancestors that a recursive mkdir may create below docsRoot. */
const missingParentDirectories = Effect.fn("missingParentDirectories")(function* (docsRoot: string, bundleAbs: string) {
  const rootAbs = resolve(docsRoot);
  const fs = docsFs(docsRoot);
  const missing: string[] = [];
  let current = dirname(bundleAbs);
  while (current !== rootAbs) {
    if (yield* pathExists(fs, current)) break;
    missing.push(relative(rootAbs, current).split(sep).join("/"));
    current = dirname(current);
  }
  return missing;
});

const removeCreatedParentDirectories = Effect.fn("removeCreatedParentDirectories")(function* (
  docsRoot: string,
  paths: string[],
): Effect.fn.Return<ReplayTreeOpInverseResult> {
  const rootAbs = resolve(docsRoot);
  const fs = docsFs(docsRoot);
  const deepestFirst = [...paths].sort(
    (left, right) => right.split("/").length - left.split("/").length,
  );
  const refused = preflightError(fs, deepestFirst.map((path) => ({ path, intent: "remove" as const })));
  if (refused) return refused;
  for (const path of deepestFirst) {
    if (!isSafeSnapshotPath(path)) {
      return { ok: false, status: 422, detail: "Tree inverse contains an invalid parent path." };
    }
    const directoryAbs = resolve(rootAbs, path);
    if (!directoryAbs.startsWith(`${rootAbs}${sep}`)) {
      return { ok: false, status: 422, detail: "Tree inverse contains an invalid parent path." };
    }
    const removed = yield* attempt(() => fs.rmdir(directoryAbs)).pipe(
      Effect.as(null),
      Effect.catchTag("Unanswered", (failure): Effect.Effect<TreeOpError | "absent"> => {
        const error = failure.cause;
        if (isDocsPathRefusal(error)) return Effect.succeed(refusalError(error));
        if (isNodeError(error) && error.code === "ENOENT") return Effect.succeed("absent");
        if (isNodeError(error) && error.code === "ENOTEMPTY") {
          return Effect.succeed({
            ok: false,
            status: 409,
            detail: `Cannot restore the original tree: created parent is no longer empty (${path})`,
          });
        }
        return Effect.succeed({
          ok: false,
          status: 500,
          detail: `Failed to remove created parent directory ${path}: ${errorDetail(error)}`,
        });
      }),
    );
    if (removed === null || removed === "absent") continue;
    return removed;
  }
  return { ok: true };
});

function sha256(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function isNodeError(error: unknown): error is NodeJS.ErrnoException {
  return error instanceof Error && "code" in error;
}

function errorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The create inside its catch-all: every check and change after the preflight. */
const createDocBundleSteps = Effect.fn("createDocBundle.steps")(function* (
  docsRoot: string,
  docPath: string,
  title: string,
  fs: DocsFs,
  target: ResolvedBundlePath,
): Effect.fn.Return<CreateDocBundleResult, Unanswered> {
  const directoryExisted = yield* pathExists(fs, target.bundleAbs);
  const createdParentDirectories = directoryExisted
    ? []
    : yield* missingParentDirectories(docsRoot, target.bundleAbs);
  let previous: BundleSnapshot = { directories: [], files: [] };
  let recordFiles: string[] = [];
  if (directoryExisted) {
    if (yield* pathExists(fs, target.jsonAbs)) {
      return { ok: false, status: 409, detail: `A doc bundle already exists at ${docPath}` };
    }
    // Pending proposals and base-shapes record files may already sit in the
    // folder; anything else (an excluded entry included) is a different path
    // and still conflicts.
    const pendingEntries = yield* attempt(() => fs.readdirClassified(target.bundleAbs));
    if (pendingEntries.some((item) =>
      item.excluded ||
      (item.name !== "proposals.json" &&
        !(item.entry.isFile() && DOC_BESIDE_RECORD_FILES.has(item.name))))) {
      return { ok: false, status: 409, detail: `A path already exists at ${docPath}` };
    }
    const snapshot = yield* snapshotBundle(fs, target.bundleAbs);
    if ("ok" in snapshot) return snapshot;
    // Record files stay out of the inverse: undo leaves them as they are then.
    previous = {
      directories: snapshot.directories,
      files: snapshot.files.filter((file) => !isBesideRecordFile(file.relativePath)),
    };
    recordFiles = snapshot.files
      .filter((file) => isBesideRecordFile(file.relativePath))
      .map((file) => file.relativePath);
  } else {
    yield* attempt(() => fs.mkdir(dirname(target.bundleAbs), { recursive: true }));
    const taken = yield* attempt(() => fs.mkdir(target.bundleAbs)).pipe(
      Effect.as(false),
      Effect.catchTag("Unanswered", (error) => (errnoCode(error) === "EEXIST" ? Effect.succeed(true) : Effect.fail(error))),
    );
    if (taken) return { ok: false, status: 409, detail: `A path already exists at ${docPath}` };
  }

  const document = createEmptyDocDocument(target.docPath, title);
  const serialized = serializeDocDocument(document);
  const inverse: Extract<TreeOpInverse, { kind: "restore-created-doc" }> = {
    kind: "restore-created-doc",
    docPath: target.docPath,
    directoryExisted,
    directories: previous.directories,
    files: previous.files,
    createdParentDirectories,
    createdDocSha256: sha256(serialized),
    recordFiles,
  };

  const written = yield* Effect.exit(Effect.gen(function* () {
    // The new page's first version goes to the history before the page is written.
    yield* attempt(() => recordDocFileVersion(docsRoot, target.jsonAbs, serialized, { previous: null }));
    yield* attempt(() => fs.atomicWrite(target.jsonAbs, serialized));
  }));
  if (written._tag === "Failure") {
    const restored = yield* restoreCreatedDocBundle(docsRoot, inverse);
    if (!restored.ok) {
      return {
        ok: false,
        status: 500,
        detail: `Failed to create doc bundle: ${errorDetail(originalError(Cause.squash(written.cause)))}; ${restored.detail}`,
      };
    }
    return yield* Effect.failCause(written.cause);
  }

  return {
    ok: true,
    docPath: target.docPath,
    document,
    inverse,
  };
});

/** Creates a minimal valid bundle with one empty root block. */
const createDocBundleEffect = Effect.fn("createDocBundle")(function* (
  docsRoot: string,
  docPath: string,
  title: string,
): Effect.fn.Return<CreateDocBundleResult> {
  const excluded = excludedPathError(docsRoot, docPath);
  if (excluded) return excluded;
  const target = resolveBundlePath(docsRoot, docPath);
  if (!target) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${docPath}` };
  }

  const fs = docsFs(docsRoot);
  // Every target the create may make, before the first change.
  const refused = preflightError(fs, [
    { path: dirname(target.bundleAbs), intent: "mkdir" },
    { path: target.bundleAbs, intent: "mkdir" },
    { path: target.jsonAbs, intent: "write" },
  ]);
  if (refused) return refused;

  return yield* createDocBundleSteps(docsRoot, docPath, title, fs, target).pipe(
    Effect.catchCause(answerFailure("Failed to create doc bundle")),
  );
});

/** Creates a minimal valid bundle with one empty root block. */
export async function createDocBundle(
  docsRoot: string,
  docPath: string,
  title: string,
): Promise<CreateDocBundleResult> {
  return Effect.runPromise(createDocBundleEffect(docsRoot, docPath, title));
}

// Port note (S-STRUCT): BundleSnapshot stays a TypeScript type: it uses DeletedBundleFile, which stays a TypeScript type.
type BundleSnapshot = {
  directories: string[];
  files: DeletedBundleFile[];
  nestedBundlePath?: string | undefined;
};

/**
 * Captures every regular file recursively and rejects symlinks, special
 * files and excluded entries (the chokepoint judges each entry lexically and
 * at its canonical location).
 */
const snapshotBundle = Effect.fn("snapshotBundle")(function* (fs: DocsFs, bundleAbs: string): Effect.fn.Return<BundleSnapshot | TreeOpError> {
  const directories: string[] = [];
  const files: DeletedBundleFile[] = [];
  let nestedBundlePath: string | undefined;

  const walk = (directoryAbs: string, directoryRel: string): Effect.Effect<TreeOpError | null, Unanswered> => Effect.gen(function* () {
    const entries = yield* attempt(() => fs.readdirClassified(directoryAbs));
    for (const { entry, excluded, rel } of entries) {
      const entryRel = directoryRel ? `${directoryRel}/${entry.name}` : entry.name;
      const entryAbs = join(directoryAbs, entry.name);
      if (excluded) {
        return { ok: false, status: 403, detail: `Doc bundle holds a path this docs project excludes: ${rel}` };
      }
      if (entry.isSymbolicLink()) {
        return {
          ok: false,
          status: 422,
          detail: `Doc bundle contains an unsupported symbolic link: ${entryRel}`,
        };
      }
      if (entry.isDirectory()) {
        directories.push(entryRel);
        const failure = yield* walk(entryAbs, entryRel);
        if (failure) return failure;
        continue;
      }
      if (!entry.isFile()) {
        return {
          ok: false,
          status: 422,
          detail: `Doc bundle contains an unsupported filesystem entry: ${entryRel}`,
        };
      }
      if (directoryRel && entry.name.toLowerCase() === "doc.json") {
        nestedBundlePath = directoryRel;
      }
      files.push({ relativePath: entryRel, bytes: new Uint8Array(yield* attempt(() => fs.readFile(entryAbs))) });
    }
    return null;
  });

  const failure = yield* walk(bundleAbs, "").pipe(Effect.catchCause(answerFailure("Failed to capture doc bundle")));
  if (failure) return failure;
  return { directories, files, nestedBundlePath };
});

/** A bundle's captured files as the docs-root-relative paths the backlinks index uses. */
const sourcePaths = (docPath: string, files: DeletedBundleFile[]) => files.map((file) => `${docPath}/${file.relativePath}`);

/** Deletes a bundle after capturing byte-identical contents for rollback. */
const deleteDocBundleEffect = Effect.fn("deleteDocBundle")(function* (
  docsRoot: string,
  docPath: string,
): Effect.fn.Return<DeleteDocBundleResult> {
  const excluded = excludedPathError(docsRoot, docPath);
  if (excluded) return excluded;
  const target = resolveBundlePath(docsRoot, docPath);
  if (!target) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${docPath}` };
  }

  const fs = docsFs(docsRoot);
  const present = yield* pathExists(fs, target.jsonAbs).pipe(
    Effect.catchCause(answerFailure("Failed to inspect doc bundle")),
  );
  if (present !== true) {
    return present === false ? { ok: false, status: 404, detail: `No doc bundle found at ${docPath}` } : present;
  }

  // The whole folder goes: refuse before any change when it holds a
  // knowledge-base record file (entity.json, reference.json, tasks/*.json, ...)
  // or a path the project excludes.
  const guard = yield* attempt(() => guardWholeFolderOperation(docsRoot, target.docPath, { operation: "delete" })).pipe(
    Effect.catchCause((cause): Effect.Effect<TreeOpError> => Effect.succeed({
      ok: false,
      status: 500,
      detail: `Failed to inspect doc bundle: ${errorDetail(originalError(Cause.squash(cause)))}`,
    })),
  );
  if (!guard.ok) return { ok: false, status: guard.status, detail: guard.detail };

  const snapshot = yield* snapshotBundle(fs, target.bundleAbs);
  if ("ok" in snapshot) return snapshot;
  if (snapshot.nestedBundlePath) {
    return {
      ok: false,
      status: 409,
      detail: `Cannot delete ${docPath}: nested doc bundle exists at ${snapshot.nestedBundlePath}`,
    };
  }

  const journaled = yield* journalDeletedBundle(docsRoot, target, snapshot);
  if ("ok" in journaled) return journaled;
  yield* Effect.promise(() => reindexSourcesBestEffort(docsRoot, [], sourcePaths(target.docPath, snapshot.files)));

  return {
    ok: true,
    docPath: target.docPath,
    inverse: {
      kind: "restore-doc",
      docPath: target.docPath,
      directories: snapshot.directories,
      files: snapshot.files,
      journal: journaled.journal,
    },
  };
});

/** Deletes a bundle after capturing byte-identical contents for rollback. */
export async function deleteDocBundle(
  docsRoot: string,
  docPath: string,
): Promise<DeleteDocBundleResult> {
  return Effect.runPromise(deleteDocBundleEffect(docsRoot, docPath));
}

const TREE_JOURNAL_DIR = ".changesets/tree-journal";

/**
 * Durable recovery evidence for a bundle deletion: the folder is moved (not
 * removed) into `.changesets/tree-journal/<id>/deleted`, next to a manifest
 * that names the doc path and every file's sha256. The bytes therefore
 * survive a service restart, which the in-memory undo ledger does not.
 */
const journalDeletedBundle = Effect.fn("journalDeletedBundle")(function* (
  docsRoot: string,
  target: ResolvedBundlePath,
  snapshot: BundleSnapshot,
): Effect.fn.Return<{ journal: string } | TreeOpError> {
  const rootAbs = resolve(docsRoot);
  const fs = docsFs(docsRoot);
  const id = randomUUID();
  const journal = `${TREE_JOURNAL_DIR}/${id}`;
  const journalAbs = join(rootAbs, journal);
  // The folder leaves, the journal receives it: every target before the first change.
  const refused = preflightError(fs, [
    { path: target.bundleAbs, intent: "rename-from" },
    { path: journalAbs, intent: "mkdir" },
    { path: join(journalAbs, "manifest.json"), intent: "write" },
    { path: join(journalAbs, "deleted"), intent: "rename-to" },
  ]);
  if (refused) return refused;
  const steps = Effect.gen(function* (): Effect.fn.Return<{ journal: string } | TreeOpError, Unanswered> {
    for (const segment of [".changesets", TREE_JOURNAL_DIR]) {
      const segmentAbs = join(rootAbs, segment);
      if ((yield* pathExists(fs, segmentAbs)) && (yield* attempt(() => fs.lstat(segmentAbs))).isSymbolicLink()) {
        return { ok: false, status: 422, detail: `Recovery journal folder is a symbolic link: ${segment}` };
      }
    }
    yield* attempt(() => fs.mkdir(journalAbs, { recursive: true }));
    const manifest = {
      id,
      kind: "delete-doc",
      docPath: target.docPath,
      deletedAt: new Date().toISOString(),
      directories: snapshot.directories,
      files: snapshot.files.map((file) => ({ path: file.relativePath, sha256: sha256(file.bytes) })),
    };
    yield* attempt(() => fs.writeFile(join(journalAbs, "manifest.json"), `${JSON.stringify({ ...manifest, status: "prepared" }, null, 2)}\n`));
    yield* attempt(() => fs.rename(target.bundleAbs, join(journalAbs, "deleted")));
    yield* attempt(() => fs.writeFile(join(journalAbs, "manifest.json"), `${JSON.stringify({ ...manifest, status: "deleted" }, null, 2)}\n`));
    return { journal };
  });
  return yield* steps.pipe(
    Effect.catchCause((cause) => Effect.gen(function* () {
      // The folder left but the journal step failed after: put it back before answering.
      const sourceGone = !(yield* pathExists(fs, target.bundleAbs).pipe(Effect.orElseSucceed(() => true)));
      if (sourceGone && (yield* pathExists(fs, join(journalAbs, "deleted")).pipe(Effect.orElseSucceed(() => false)))) {
        yield* attempt(() => fs.rename(join(journalAbs, "deleted"), target.bundleAbs)).pipe(Effect.ignore);
      }
      return yield* answerFailure("Failed to delete doc bundle")(cause);
    })),
  );
});

function isSafeSnapshotPath(relativePath: string): boolean {
  if (!relativePath || relativePath.includes("\0")) return false;
  if (relativePath.startsWith("/") || relativePath.startsWith("\\")) return false;
  return relativePath
    .split(/[\\/]/)
    .every((segment) => segment.length > 0 && segment !== "." && segment !== "..");
}

function hasSafeSnapshotPaths(directories: string[], files: DeletedBundleFile[]): boolean {
  return directories.every(isSafeSnapshotPath) &&
    files.every((file) => isSafeSnapshotPath(file.relativePath));
}

/**
 * Reconciles an existing directory to a byte-identical captured snapshot.
 * Files `preserve` accepts are neither removed nor written.
 */
const restoreBundleContents = Effect.fn("restoreBundleContents")(function* (
  docsRoot: string,
  fs: DocsFs,
  bundleAbs: string,
  directories: string[],
  files: DeletedBundleFile[],
  preserve: (relativePath: string) => boolean = () => false,
): Effect.fn.Return<TreeOpError | null> {
  const current = yield* snapshotBundle(fs, bundleAbs);
  if ("ok" in current) return current;

  const expectedDirectories = new Set(directories);
  const expectedFiles = new Set(files.map((file) => file.relativePath));
  const removedFiles = current.files.filter((file) => !expectedFiles.has(file.relativePath) && !preserve(file.relativePath));
  const removedDirectories = current.directories.filter((directory) => !expectedDirectories.has(directory));
  const writtenFiles = files.filter((file) => !preserve(file.relativePath));
  // Every removal (unlink inverses included) and every write, before the first change.
  const refused = preflightError(fs, [
    ...removedFiles.map((file) => ({ path: join(bundleAbs, file.relativePath), intent: "remove" as const })),
    ...removedDirectories.map((directory) => ({ path: join(bundleAbs, directory), intent: "remove" as const })),
    ...directories.map((directory) => ({ path: join(bundleAbs, directory), intent: "mkdir" as const })),
    ...writtenFiles.map((file) => ({ path: join(bundleAbs, file.relativePath), intent: "write" as const })),
  ]);
  if (refused) return refused;
  const steps = Effect.gen(function* () {
    for (const file of removedFiles) {
      yield* attempt(() => fs.rm(join(bundleAbs, file.relativePath)));
    }
    for (const directory of [...removedDirectories].sort(
      (left, right) => right.split("/").length - left.split("/").length,
    )) {
      yield* attempt(() => fs.rm(join(bundleAbs, directory), { recursive: true }));
    }

    for (const directory of [...directories].sort(
      (left, right) => left.split("/").length - right.split("/").length,
    )) {
      const directoryAbs = join(bundleAbs, directory);
      if (yield* pathExists(fs, directoryAbs)) {
        const stat = yield* attempt(() => fs.lstat(directoryAbs));
        if (!stat.isDirectory()) yield* attempt(() => fs.rm(directoryAbs));
      }
      yield* attempt(() => fs.mkdir(directoryAbs, { recursive: true }));
    }
    for (const file of writtenFiles) {
      const fileAbs = join(bundleAbs, file.relativePath);
      if (yield* pathExists(fs, fileAbs)) {
        const stat = yield* attempt(() => fs.lstat(fileAbs));
        if (!stat.isFile()) yield* attempt(() => fs.rm(fileAbs, { recursive: true }));
      }
      yield* attempt(() => fs.mkdir(dirname(fileAbs), { recursive: true }));
      const previous = (yield* pathExists(fs, fileAbs)) ? yield* attempt(() => fs.readFile(fileAbs)) : null;
      yield* attempt(() => recordDocFileVersion(docsRoot, fileAbs, file.bytes, { previous }));
      yield* attempt(() => fs.writeFile(fileAbs, file.bytes));
    }
    return null;
  });
  return yield* steps.pipe(Effect.catchCause(answerFailure("Failed to restore prior bundle contents")));
});

/**
 * Everything in the created bundle's folder (and in the parent folders the
 * create made) that the create did not make and the inverse will not
 * restore: later documents, annotations, assets, nested bundles, record
 * files, or an edited doc.json. Undo refuses on any of them before changing
 * anything, so it never removes record-owned content or later additions.
 */
const laterAdditions = Effect.fn("laterAdditions")(function* (
  docsRoot: string,
  target: ResolvedBundlePath,
  inverse: Extract<TreeOpInverse, { kind: "restore-created-doc" }>,
): Effect.fn.Return<{ additions: string[] } | TreeOpError, Unanswered> {
  const additions: string[] = [];
  const fs = docsFs(docsRoot);
  if (yield* pathExists(fs, target.bundleAbs)) {
    const current = yield* snapshotBundle(fs, target.bundleAbs);
    if ("ok" in current) return current;
    const priorFiles = new Set(inverse.files.map((file) => file.relativePath));
    const priorDirectories = new Set(inverse.directories);
    const records = new Set(inverse.recordFiles);
    for (const directory of current.directories) {
      if (!priorDirectories.has(directory)) additions.push(`${inverse.docPath}/${directory}/`);
    }
    for (const file of current.files) {
      if (file.relativePath === "doc.json") {
        if (sha256(file.bytes) !== inverse.createdDocSha256) additions.push(`${inverse.docPath}/doc.json (edited since the create)`);
        continue;
      }
      if (priorFiles.has(file.relativePath) || records.has(file.relativePath)) continue;
      additions.push(`${inverse.docPath}/${file.relativePath}`);
    }
  }
  // Parent folders the create made hold only the next folder of the chain.
  const rootAbs = resolve(docsRoot);
  const chain = [target.docPath, ...[...inverse.createdParentDirectories].sort(
    (left, right) => right.split("/").length - left.split("/").length,
  )];
  for (let index = 1; index < chain.length; index += 1) {
    const parent = chain[index];
    const child = chain[index - 1];
    invariant(parent !== undefined && child !== undefined, "the parent chain index stays inside the chain");
    if (!isSafeSnapshotPath(parent)) {
      return { ok: false, status: 422, detail: "Tree inverse contains an invalid parent path." };
    }
    // Excluded entries count as additions too: undo never removes a folder holding them.
    const entries = yield* attempt(() => fs.readdirClassified(join(rootAbs, parent))).pipe(
      Effect.map((items) => items.map((item) => item.name)),
      Effect.catchTag("Unanswered", (error) => (errnoCode(error) === "ENOENT" ? Effect.succeed(null) : Effect.fail(error))),
    );
    if (entries === null) continue;
    const expected = basename(child);
    for (const name of entries) if (name !== expected) additions.push(`${parent}/${name}`);
  }
  return { additions };
});

/**
 * Restores the bundle-directory state captured immediately before create-doc:
 * removes the created doc.json (and the folders the create made) and restores
 * the prior proposals.json. Refuses with 409 before any change when anything
 * the create did not make is present. Base-shapes record files that sat in
 * the folder before the create are never removed or rewritten.
 */
const restoreCreatedDocBundle = Effect.fn("restoreCreatedDocBundle")(function* (
  docsRoot: string,
  inverse: Extract<TreeOpInverse, { kind: "restore-created-doc" }>,
): Effect.fn.Return<ReplayTreeOpInverseResult> {
  const excluded = excludedPathError(docsRoot, inverse.docPath);
  if (excluded) return excluded;
  const target = resolveBundlePath(docsRoot, inverse.docPath);
  if (!target) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${inverse.docPath}` };
  }
  if (!hasSafeSnapshotPaths(inverse.directories, inverse.files)) {
    return { ok: false, status: 422, detail: "Created bundle snapshot contains an invalid path." };
  }

  const fs = docsFs(docsRoot);
  // The created doc.json and folder, and the parents the create made, before the first change.
  const refused = preflightError(fs, [
    { path: target.jsonAbs, intent: "remove" },
    ...(inverse.directoryExisted ? [] : [{ path: target.bundleAbs, intent: "remove" as const }]),
    ...inverse.createdParentDirectories.map((path) => ({ path, intent: "remove" as const })),
  ]);
  if (refused) return refused;

  const steps = Effect.gen(function* (): Effect.fn.Return<TreeOpError | null, Unanswered> {
    const found = yield* laterAdditions(docsRoot, target, inverse);
    if ("ok" in found) return found;
    if (found.additions.length > 0) {
      const shown = found.additions.slice(0, 20).join(", ");
      return {
        ok: false,
        status: 409,
        detail:
          `Cannot undo the create of ${inverse.docPath}: it now holds content the create did not make ` +
          `(${shown}${found.additions.length > 20 ? `, and ${found.additions.length - 20} more` : ""}). ` +
          "Undo those changes first; nothing was changed.",
      };
    }
    if (!inverse.directoryExisted) {
      yield* attempt(() => fs.rm(target.jsonAbs, { force: true }));
      yield* attempt(() => fs.rmdir(target.bundleAbs)).pipe(
        Effect.catchTag("Unanswered", (error) => (errnoCode(error) === "ENOENT" ? Effect.void : Effect.fail(error))),
      );
    } else {
      if (!(yield* pathExists(fs, target.bundleAbs))) {
        yield* attempt(() => fs.mkdir(target.bundleAbs, { recursive: true }));
      }
      const records = new Set(inverse.recordFiles);
      const failure = yield* restoreBundleContents(
        docsRoot,
        fs,
        target.bundleAbs,
        inverse.directories,
        inverse.files,
        (relativePath) => records.has(relativePath),
      );
      if (failure) return failure;
    }
    return null;
  });
  const failure = yield* steps.pipe(Effect.catchCause(answerFailure("Failed to restore created doc bundle")));
  if (failure) return failure;

  return yield* removeCreatedParentDirectories(docsRoot, inverse.createdParentDirectories);
});

/** Restore into a sibling temp directory, then rename the completed snapshot into place. */
const restoreDeletedDocBundle = Effect.fn("restoreDeletedDocBundle")(function* (
  docsRoot: string,
  inverse: Extract<TreeOpInverse, { kind: "restore-doc" }>,
): Effect.fn.Return<ReplayTreeOpInverseResult> {
  const excluded = excludedPathError(docsRoot, inverse.docPath);
  if (excluded) return excluded;
  const target = resolveBundlePath(docsRoot, inverse.docPath);
  if (!target) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${inverse.docPath}` };
  }
  if (!hasSafeSnapshotPaths(inverse.directories, inverse.files)) {
    return { ok: false, status: 422, detail: "Deleted bundle snapshot contains an invalid path." };
  }

  const fs = docsFs(docsRoot);
  const tempAbs = `${target.bundleAbs}.restore-${randomUUID()}`;
  // The landing folder, the temp folder and every restored file, before the first change.
  const refused = preflightError(fs, [
    { path: dirname(target.bundleAbs), intent: "mkdir" },
    { path: tempAbs, intent: "mkdir" },
    { path: target.bundleAbs, intent: "rename-to" },
    ...inverse.directories.map((directory) => ({ path: join(target.bundleAbs, directory), intent: "mkdir" as const })),
    ...inverse.files.map((file) => ({ path: join(target.bundleAbs, file.relativePath), intent: "write" as const })),
  ]);
  if (refused) return refused;
  const steps = Effect.gen(function* (): Effect.fn.Return<TreeOpError | null, Unanswered> {
    if (yield* pathExists(fs, target.bundleAbs)) {
      return {
        ok: false,
        status: 409,
        detail: `Cannot restore ${inverse.docPath}: the destination already exists`,
      };
    }

    yield* attempt(() => fs.mkdir(dirname(target.bundleAbs), { recursive: true }));
    yield* attempt(() => fs.mkdir(tempAbs));
    const directories = [...inverse.directories].sort(
      (left, right) => left.split("/").length - right.split("/").length,
    );
    for (const directory of directories) {
      yield* attempt(() => fs.mkdir(join(tempAbs, directory), { recursive: true }));
    }
    for (const file of inverse.files) {
      const fileAbs = join(tempAbs, file.relativePath);
      yield* attempt(() => fs.mkdir(dirname(fileAbs), { recursive: true }));
      yield* attempt(() => fs.writeFile(fileAbs, file.bytes));
    }
    // The restored pages' versions go to the history before the bundle is back in place.
    for (const file of inverse.files) {
      // The destination was checked free above: a restored page has no bytes to replace.
      yield* attempt(() => recordDocFileVersion(docsRoot, join(target.bundleAbs, file.relativePath), file.bytes, { previous: null }));
    }
    yield* attempt(() => fs.rename(tempAbs, target.bundleAbs));
    return null;
  });
  const failure = yield* steps.pipe(
    Effect.catchCause((cause) =>
      attempt(() => fs.rm(tempAbs, { recursive: true, force: true })).pipe(
        Effect.ignore,
        Effect.andThen(answerFailure("Failed to restore doc bundle")(cause)),
      )),
  );
  if (failure) return failure;
  // The bundle is back in place: its durable deletion journal is spent.
  const journal = inverse.journal;
  if (journal && isSafeSnapshotPath(journal) && journal.startsWith(`${TREE_JOURNAL_DIR}/`)) {
    yield* attempt(() => fs.rm(journal, { recursive: true, force: true })).pipe(Effect.ignore);
  }
  yield* Effect.promise(() => reindexSourcesBestEffort(docsRoot, sourcePaths(target.docPath, inverse.files), []));
  return { ok: true };
});

/** Maps unexpected move errors for change-set apply and undo. */
const executeMove = (docsRoot: string, from: string, to: string): Effect.Effect<MoveDocResult> =>
  attempt(() => moveDocWithRewrites(docsRoot, from, to)).pipe(
    Effect.catchCause((cause): Effect.Effect<MoveDocResult> => Effect.succeed({
      ok: false,
      status: 500,
      detail: `Failed to move doc bundle: ${errorDetail(originalError(Cause.squash(cause)))}`,
    })),
  );

/** Moves a bundle and returns a move-back inverse. */
const moveDocTreeBundleEffect = Effect.fn("moveDocTreeBundle")(function* (
  docsRoot: string,
  from: string,
  to: string,
): Effect.fn.Return<MoveDocTreeBundleResult> {
  const excluded = excludedPathError(docsRoot, from) ?? excludedPathError(docsRoot, to);
  if (excluded) return excluded;
  const target = resolveBundlePath(docsRoot, to);
  if (!target) {
    return { ok: false, status: 400, detail: `Invalid docs path: ${to}` };
  }
  const inspected = yield* missingParentDirectories(docsRoot, target.bundleAbs).pipe(
    Effect.map((createdParentDirectories) => ({ createdParentDirectories })),
    Effect.catchCause((cause): Effect.Effect<TreeOpError> => Effect.succeed({
      ok: false,
      status: 500,
      detail: `Failed to inspect move destination: ${errorDetail(originalError(Cause.squash(cause)))}`,
    })),
  );
  if ("ok" in inspected) return inspected;
  const moved = yield* executeMove(docsRoot, from, to);
  if (!moved.ok) return moved;
  return {
    ...moved,
    inverse: {
      kind: "move-doc",
      from: moved.moved.toPath,
      to: moved.moved.fromPath,
      createdParentDirectories: inspected.createdParentDirectories,
    },
  };
});

/** Moves a bundle and returns a move-back inverse. */
export async function moveDocTreeBundle(
  docsRoot: string,
  from: string,
  to: string,
): Promise<MoveDocTreeBundleResult> {
  return Effect.runPromise(moveDocTreeBundleEffect(docsRoot, from, to));
}

/** Executes a positioned change-set tree op; `position` is ordering metadata only. Never fails: errors are results. */
export function executeTreeOpEffect(
  docsRoot: string,
  op: DocChangeSetTreeOp & { position: number },
): Effect.Effect<ExecuteTreeOpResult> {
  switch (op.kind) {
    case "create-doc":
      return createDocBundleEffect(docsRoot, op.docPath, op.title);
    case "delete-doc":
      return deleteDocBundleEffect(docsRoot, op.docPath);
    case "move-doc":
      return moveDocTreeBundleEffect(docsRoot, op.from, op.to);
  }
}

/** Executes a positioned change-set tree op; `position` is ordering metadata only. */
export async function executeTreeOp(
  docsRoot: string,
  op: DocChangeSetTreeOp & { position: number },
): Promise<ExecuteTreeOpResult> {
  return Effect.runPromise(executeTreeOpEffect(docsRoot, op));
}

/** Replays one inverse. Move-back residual rewrite failures remain visible to the caller. Never fails: errors are results. */
export const replayTreeOpInverseEffect = Effect.fn("replayTreeOpInverse")(function* (
  docsRoot: string,
  inverse: TreeOpInverse,
): Effect.fn.Return<ReplayTreeOpInverseResult> {
  switch (inverse.kind) {
    case "restore-created-doc":
      return yield* restoreCreatedDocBundle(docsRoot, inverse);
    case "restore-doc":
      return yield* restoreDeletedDocBundle(docsRoot, inverse);
    case "move-doc": {
      const moved = yield* executeMove(docsRoot, inverse.from, inverse.to);
      if (!moved.ok) return moved;
      if (moved.failures.length > 0) return { ok: true, failures: moved.failures };
      return yield* removeCreatedParentDirectories(docsRoot, inverse.createdParentDirectories);
    }
  }
});

/** Replays one inverse. Move-back residual rewrite failures remain visible to the caller. */
export async function replayTreeOpInverse(
  docsRoot: string,
  inverse: TreeOpInverse,
): Promise<ReplayTreeOpInverseResult> {
  return Effect.runPromise(replayTreeOpInverseEffect(docsRoot, inverse));
}

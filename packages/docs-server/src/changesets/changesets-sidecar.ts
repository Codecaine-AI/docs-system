import { randomUUID } from "node:crypto";
import { join, resolve } from "node:path";

import { isSafeRelativePath } from "@codecaine-ai/docs-index/paths";
import { docsFs } from "@codecaine-ai/docs-index/safe-path";

import { withPathLock } from "../path-mutex";
import { Effect, Schema } from "effect"

import { attempt, errnoCode, parseJson, type Unanswered } from "./promise-boundary";

/** Corpus-level directory containing one JSON file per change-set. */
export const CHANGESETS_DIRECTORY = ".changesets";

export const DocChangeSetStatus = Schema.Literals(["open", "applied", "declined"])
export type DocChangeSetStatus = typeof DocChangeSetStatus.Type

export const DocChangeSetTreeOp = Schema.Union([Schema.Struct({ kind: Schema.mutableKey(Schema.Literal("create-doc")), docPath: Schema.mutableKey(Schema.String), title: Schema.mutableKey(Schema.String) }), Schema.Struct({ kind: Schema.mutableKey(Schema.Literal("delete-doc")), docPath: Schema.mutableKey(Schema.String) }), Schema.Struct({ kind: Schema.mutableKey(Schema.Literal("move-doc")), from: Schema.mutableKey(Schema.String), to: Schema.mutableKey(Schema.String) })])
export type DocChangeSetTreeOp = typeof DocChangeSetTreeOp.Type

// Port note (S-STRUCT): PositionedDocChangeSetTreeOp stays a TypeScript type: it intersects `DocChangeSetTreeOp`, which is not a struct of this file.
export type PositionedDocChangeSetTreeOp = DocChangeSetTreeOp & { position: number };

export const DocChangeSetEntry = Schema.Struct({
  docPath: Schema.mutableKey(Schema.String),
  proposalId: Schema.mutableKey(Schema.String)
})
export type DocChangeSetEntry = typeof DocChangeSetEntry.Type

export const DocChangeSetAnnotationMigration = Schema.Struct({
  fromDocPath: Schema.mutableKey(Schema.String),
  toDocPath: Schema.mutableKey(Schema.String),
  blockIds: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  remap: Schema.mutableKey(Schema.optionalKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.String))))
})
export type DocChangeSetAnnotationMigration = typeof DocChangeSetAnnotationMigration.Type

/** Who closed a change-set: a person, its pull request (merged or closed), or its Session reaching done with no PR. */
export const DocChangeSetResolvedBy = Schema.Literals(["person", "pr-merged", "pr-closed", "session-done"])
export type DocChangeSetResolvedBy = typeof DocChangeSetResolvedBy.Type

export const DOC_CHANGESET_RESOLVED_BY: readonly DocChangeSetResolvedBy[] = ["person", "pr-merged", "pr-closed", "session-done"];

/** Why the last accept refused: each page whose live hash is not the base its proposal was staged on. */
export const DocChangeSetConflict = Schema.Struct({
  at: Schema.mutableKey(Schema.String),
  detail: Schema.mutableKey(Schema.String),
  pages: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.Struct({ docPath: Schema.mutableKey(Schema.String), baseHash: Schema.mutableKey(Schema.String), liveHash: Schema.mutableKey(Schema.NullOr(Schema.String)) }))))
})
export type DocChangeSetConflict = typeof DocChangeSetConflict.Type

// Port note (S-STRUCT): DocChangeSet stays a TypeScript type: it uses PositionedDocChangeSetTreeOp, which stays a TypeScript type.
export type DocChangeSet = {
  id: string;
  summary: string;
  status: DocChangeSetStatus;
  sessionId?: string;
  /** The code branch the change-set was staged on (a Session branch). */
  branch?: string;
  /** The pull request of that branch, once bound. */
  prUrl?: string;
  /** Set when an accept found a stale base; the status stays open. Cleared by a later accept that applies. */
  conflict?: DocChangeSetConflict;
  resolvedBy?: DocChangeSetResolvedBy;
  annotationId?: string;
  annotationDocPath?: string;
  alias?: string;
  entries: DocChangeSetEntry[];
  treeOps: PositionedDocChangeSetTreeOp[];
  annotationMigrations?: DocChangeSetAnnotationMigration[];
  createdAt: string;
  resolvedAt?: string;
  compoundPatchId?: string;
};

// Port note (S-STRUCT): CreateDocChangeSetInput stays a TypeScript type: it uses PositionedDocChangeSetTreeOp, which stays a TypeScript type.
export type CreateDocChangeSetInput = {
  summary: string;
  sessionId?: string | undefined;
  branch?: string | undefined;
  annotationId?: string | undefined;
  annotationDocPath?: string | undefined;
  alias?: string | undefined;
  entries: DocChangeSetEntry[];
  treeOps?: PositionedDocChangeSetTreeOp[];
  annotationMigrations?: DocChangeSetAnnotationMigration[];
};

export const ChangeSetSidecarFailure = Schema.Struct({
  ok: Schema.mutableKey(Schema.Literal(false)),
  status: Schema.mutableKey(Schema.Literals([400, 404, 422, 500])),
  detail: Schema.mutableKey(Schema.String)
})
export type ChangeSetSidecarFailure = typeof ChangeSetSidecarFailure.Type

// Port note (S-ALIAS): ReadChangeSetRecordResult stays a TypeScript type: it uses DocChangeSet, which stays a TypeScript type.
export type ReadChangeSetRecordResult =
  | { ok: true; changeset: DocChangeSet }
  | ChangeSetSidecarFailure;

// Port note (S-ALIAS): ListChangeSetRecordsResult stays a TypeScript type: it uses DocChangeSet, which stays a TypeScript type.
export type ListChangeSetRecordsResult =
  | { ok: true; changesets: DocChangeSet[] }
  | ChangeSetSidecarFailure;

// Port note (S-ALIAS): WriteChangeSetRecordResult stays a TypeScript type: it uses ReadChangeSetRecordResult, which stays a TypeScript type.
export type WriteChangeSetRecordResult = ReadChangeSetRecordResult;
// Port note (S-ALIAS): CreateChangeSetRecordResult stays a TypeScript type: it uses ReadChangeSetRecordResult, which stays a TypeScript type.
export type CreateChangeSetRecordResult = ReadChangeSetRecordResult;

const CHANGESET_ID_PATTERN = /^[A-Za-z0-9-]+$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** IDs are also filenames, so only a single traversal-free path component is allowed. */
export function isValidChangeSetId(id: string): boolean {
  return CHANGESET_ID_PATTERN.test(id);
}

function isOptionalString(record: Record<string, unknown>, key: string): boolean {
  return record[key] === undefined || typeof record[key] === "string";
}

function isValidEntry(value: unknown): value is DocChangeSetEntry {
  return isRecord(value) &&
    typeof value.docPath === "string" &&
    isSafeRelativePath(value.docPath) &&
    typeof value.proposalId === "string" &&
    value.proposalId.length > 0;
}

function isValidTreeOp(
  value: unknown,
  entryCount: number,
): value is PositionedDocChangeSetTreeOp {
  if (!isRecord(value) || !Number.isInteger(value.position)) return false;
  const position = value.position as number;
  if (position < 0 || position > entryCount) return false;

  switch (value.kind) {
    case "create-doc":
      return typeof value.docPath === "string" &&
        isSafeRelativePath(value.docPath) &&
        typeof value.title === "string";
    case "delete-doc":
      return typeof value.docPath === "string" && isSafeRelativePath(value.docPath);
    case "move-doc":
      return typeof value.from === "string" &&
        isSafeRelativePath(value.from) &&
        typeof value.to === "string" &&
        isSafeRelativePath(value.to);
    default:
      return false;
  }
}

function isValidAnnotationMigration(
  value: unknown,
): value is DocChangeSetAnnotationMigration {
  if (!isRecord(value) ||
      typeof value.fromDocPath !== "string" ||
      !isSafeRelativePath(value.fromDocPath) ||
      typeof value.toDocPath !== "string" ||
      !isSafeRelativePath(value.toDocPath) ||
      !Array.isArray(value.blockIds) ||
      !value.blockIds.every((id) => typeof id === "string" && id.length > 0)) {
    return false;
  }
  if (value.remap === undefined) return true;
  return isRecord(value.remap) && Object.entries(value.remap).every(
    ([from, to]) => from.length > 0 && typeof to === "string" && to.length > 0,
  );
}

function isValidConflict(value: unknown): value is DocChangeSetConflict {
  return isRecord(value) &&
    typeof value.at === "string" &&
    typeof value.detail === "string" &&
    Array.isArray(value.pages) &&
    value.pages.every((page) => isRecord(page) &&
      typeof page.docPath === "string" &&
      typeof page.baseHash === "string" &&
      (page.liveHash === null || typeof page.liveHash === "string"));
}

/** Runtime schema guard used for every record loaded from or written to disk. */
export function isDocChangeSet(value: unknown): value is DocChangeSet {
  if (!isRecord(value)) return false;
  if (typeof value.id !== "string" || !isValidChangeSetId(value.id)) return false;
  if (typeof value.summary !== "string") return false;
  if (value.status !== "open" && value.status !== "applied" && value.status !== "declined") {
    return false;
  }
  if (!isOptionalString(value, "sessionId") ||
      !isOptionalString(value, "branch") ||
      !isOptionalString(value, "prUrl") ||
      !isOptionalString(value, "annotationId") ||
      !isOptionalString(value, "alias") ||
      !isOptionalString(value, "resolvedAt")) {
    return false;
  }
  if (value.annotationDocPath !== undefined &&
      (typeof value.annotationDocPath !== "string" ||
       !isSafeRelativePath(value.annotationDocPath))) {
    return false;
  }
  if (value.resolvedBy !== undefined &&
      !DOC_CHANGESET_RESOLVED_BY.includes(value.resolvedBy as DocChangeSetResolvedBy)) {
    return false;
  }
  if (value.conflict !== undefined && !isValidConflict(value.conflict)) return false;
  if (value.compoundPatchId !== undefined &&
      (typeof value.compoundPatchId !== "string" || value.compoundPatchId.length === 0)) {
    return false;
  }
  if (!Array.isArray(value.entries) || !value.entries.every(isValidEntry)) return false;
  const entryCount = value.entries.length;
  if (!Array.isArray(value.treeOps) ||
      !value.treeOps.every((op) => isValidTreeOp(op, entryCount))) {
    return false;
  }
  if (value.annotationMigrations !== undefined &&
      (!Array.isArray(value.annotationMigrations) ||
       !value.annotationMigrations.every(isValidAnnotationMigration))) {
    return false;
  }
  return typeof value.createdAt === "string";
}

/** Absolute `.changesets` directory for a corpus. */
export function changeSetsDirectoryAbs(docsRoot: string): string {
  return join(resolve(docsRoot), CHANGESETS_DIRECTORY);
}

/**
 * Resolves a record filename only after validating the id as one safe path
 * component. A null result is a caller error, never an on-disk lookup.
 */
export function changeSetRecordAbs(docsRoot: string, id: string): string | null {
  if (!isValidChangeSetId(id)) return null;
  return join(changeSetsDirectoryAbs(docsRoot), `${id}.json`);
}

function schemaFailure(id: string): ChangeSetSidecarFailure {
  return {
    ok: false,
    status: 422,
    detail: `Change-set record failed schema validation: ${id}`,
  };
}

export const readChangeSetRecordEffect = Effect.fn("readChangeSetRecord")(function* (
  docsRoot: string,
  id: string,
): Effect.fn.Return<ReadChangeSetRecordResult> {
  const abs = changeSetRecordAbs(docsRoot, id);
  if (!abs) {
    return { ok: false, status: 400, detail: `Invalid change-set id: ${id}` };
  }

  const read = yield* attempt(() => docsFs(docsRoot).readFile(abs, "utf8")).pipe(
    Effect.map((raw) => ({ raw })),
    Effect.catchTag("Unanswered", (error): Effect.Effect<{ failure: ChangeSetSidecarFailure }> => {
      if (errnoCode(error) === "ENOENT") {
        return Effect.succeed({ failure: { ok: false, status: 404, detail: `Change-set not found: ${id}` } });
      }
      return Effect.succeed({ failure: { ok: false, status: 500, detail: `Failed to read change-set: ${id}` } });
    }),
  );
  if ("failure" in read) return read.failure;

  const parsed = parseJson(read.raw);
  if (!parsed) return { ok: false, status: 422, detail: `Change-set record is not valid JSON: ${id}` };
  const value = parsed.value;
  if (!isDocChangeSet(value) || value.id !== id) return schemaFailure(id);
  return { ok: true, changeset: value };
});

export async function readChangeSetRecord(
  docsRoot: string,
  id: string,
): Promise<ReadChangeSetRecordResult> {
  return Effect.runPromise(readChangeSetRecordEffect(docsRoot, id));
}

const listChangeSetRecordsEffect = Effect.fn("listChangeSetRecords")(function* (
  docsRoot: string,
): Effect.fn.Return<ListChangeSetRecordsResult> {
  const listed = yield* attempt(() => docsFs(docsRoot).readdirEntries(changeSetsDirectoryAbs(docsRoot))).pipe(
    Effect.map((entries) => ({
      filenames: entries
        // An apply journal (`<id>.journal.json`) is not a record.
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json") && !entry.name.endsWith(".journal.json"))
        .map((entry) => entry.name)
        .sort(),
    })),
    Effect.catchTag("Unanswered", (error): Effect.Effect<{ answer: ListChangeSetRecordsResult }> => {
      if (errnoCode(error) === "ENOENT") return Effect.succeed({ answer: { ok: true, changesets: [] } });
      return Effect.succeed({ answer: { ok: false, status: 500, detail: "Failed to list change-set records" } });
    }),
  );
  if ("answer" in listed) return listed.answer;

  const changesets: DocChangeSet[] = [];
  for (const filename of listed.filenames) {
    const id = filename.slice(0, -".json".length);
    if (!isValidChangeSetId(id)) return schemaFailure(filename);
    const loaded = yield* readChangeSetRecordEffect(docsRoot, id);
    if (!loaded.ok) return loaded;
    changesets.push(loaded.changeset);
  }

  changesets.sort((left, right) =>
    left.createdAt.localeCompare(right.createdAt) || left.id.localeCompare(right.id));
  return { ok: true, changesets };
});

export async function listChangeSetRecords(
  docsRoot: string,
): Promise<ListChangeSetRecordsResult> {
  return Effect.runPromise(listChangeSetRecordsEffect(docsRoot));
}

/** The locked write of one record: a failed write answers 500 with the record id. */
const writeRecordLocked = (docsRoot: string, abs: string, content: string, changeset: DocChangeSet): Effect.Effect<WriteChangeSetRecordResult> =>
  attempt(() => docsFs(docsRoot).atomicWrite(abs, content)).pipe(
    Effect.as<WriteChangeSetRecordResult>({ ok: true, changeset }),
    Effect.orElseSucceed((): WriteChangeSetRecordResult => ({
      ok: false,
      status: 500,
      detail: `Failed to write change-set record: ${changeset.id}`,
    })),
  );

export async function writeChangeSetRecord(
  docsRoot: string,
  changeset: DocChangeSet,
): Promise<WriteChangeSetRecordResult> {
  if (!isDocChangeSet(changeset)) {
    return { ok: false, status: 422, detail: "Change-set record failed schema validation" };
  }
  const abs = changeSetRecordAbs(docsRoot, changeset.id);
  if (!abs) {
    return { ok: false, status: 400, detail: `Invalid change-set id: ${changeset.id}` };
  }
  const content = `${JSON.stringify(changeset, null, 2)}\n`;

  // The lock is the Promise path mutex: the facade runs the locked Effect once inside it.
  return withPathLock(abs, () => Effect.runPromise(writeRecordLocked(docsRoot, abs, content, changeset)));
}

/** writeChangeSetRecord for Effect callers. A failed write is a result; only the lock can fail it. */
export const writeChangeSetRecordEffect = (docsRoot: string, changeset: DocChangeSet): Effect.Effect<WriteChangeSetRecordResult, Unanswered> =>
  attempt(() => writeChangeSetRecord(docsRoot, changeset));

// Stays a Promise function: it builds the record and hands it to the writeChangeSetRecord facade.
export async function createChangeSetRecord(
  docsRoot: string,
  input: CreateDocChangeSetInput,
): Promise<CreateChangeSetRecordResult> {
  const changeset: DocChangeSet = {
    id: randomUUID(),
    summary: input.summary,
    status: "open",
    ...(input.sessionId === undefined ? {} : { sessionId: input.sessionId }),
    ...(input.branch === undefined ? {} : { branch: input.branch }),
    ...(input.annotationId === undefined ? {} : { annotationId: input.annotationId }),
    ...(input.annotationDocPath === undefined
      ? {}
      : { annotationDocPath: input.annotationDocPath }),
    ...(input.alias === undefined ? {} : { alias: input.alias }),
    entries: input.entries,
    treeOps: input.treeOps ?? [],
    ...(input.annotationMigrations === undefined
      ? {}
      : { annotationMigrations: input.annotationMigrations }),
    createdAt: new Date().toISOString(),
  };
  if (!isDocChangeSet(changeset)) {
    return { ok: false, status: 400, detail: "Invalid change-set input" };
  }
  return writeChangeSetRecord(docsRoot, changeset);
}

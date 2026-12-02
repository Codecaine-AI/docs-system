import { dirname, relative, resolve, sep } from "node:path";
import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { docsFs } from "@codecaine-ai/docs-index/safe-path";
import {
  validateAnnotationsDocument,
  type AnnotationsDocument,
  type DocAnnotation,
} from "@codecaine-ai/docs-model/annotations-schema";
import {
  ANNOTATIONS_SIDECAR_FILENAME,
  readAnnotationsSidecar,
  writeAnnotationsSidecar,
} from "../bundle";
import { createContentHash } from "../content-hash";
import { withPathLock } from "../path-mutex";
import type { DocChangeSetAnnotationMigration } from "./changesets-sidecar";
import { Cause, Effect, Schema } from "effect"

import { attempt, errnoCode, messageOf, originalError, runFacade, withOrderedLocks, type Unanswered } from "./promise-boundary";

// Port note (S-STRUCT): PreparedSource stays a TypeScript type: it uses the imported type DocChangeSetAnnotationMigration.
type PreparedSource = {
  migration: DocChangeSetAnnotationMigration;
  sourceAnnotations: AnnotationsDocument;
};
// Port note (S-ALIAS): PreparedAnnotationMigrations stays a TypeScript type: it uses PreparedSource, which stays a TypeScript type.
export type PreparedAnnotationMigrations = PreparedSource[];
export const AnnotationSidecarInverseFile = Schema.Struct({
  path: Schema.mutableKey(Schema.String),
  beforeContent: Schema.mutableKey(Schema.NullOr(Schema.String)),
  hashAfterApply: Schema.mutableKey(Schema.NullOr(Schema.String))
})
export type AnnotationSidecarInverseFile = typeof AnnotationSidecarInverseFile.Type
// Port note (S-ALIAS): ApplyAnnotationMigrationsResult stays a TypeScript type: it uses the generic type `Map<string, string>`.
export type ApplyAnnotationMigrationsResult =
  | { ok: true; files: AnnotationSidecarInverseFile[]; migratedAnnotationPaths: Map<string, string> }
  | { ok: false; status: number; detail: string };

function annotationsAbs(docsRoot: string, docPath: string): string | null {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, docPath);
  return jsonAbs ? resolve(dirname(jsonAbs), ANNOTATIONS_SIDECAR_FILENAME) : null;
}

function annotationBlockId(annotation: DocAnnotation): string | null {
  return annotation.target.kind === "block" || annotation.target.kind === "text-range"
    ? annotation.target.blockId : null;
}

function remapAnnotation(
  annotation: DocAnnotation,
  remap: Record<string, string> | undefined,
): DocAnnotation {
  const blockId = annotationBlockId(annotation);
  if (!blockId || !remap?.[blockId]) return annotation;
  return { ...annotation, target: { ...annotation.target, blockId: remap[blockId] } } as DocAnnotation;
}

/** The sidecar bytes, or null when there is no sidecar. */
const readRaw = (docsRoot: string, abs: string): Effect.Effect<string | null, Unanswered> =>
  attempt(() => docsFs(docsRoot).readFile(abs, "utf8")).pipe(
    Effect.catchTag("Unanswered", (error) => (errnoCode(error) === "ENOENT" ? Effect.succeed(null) : Effect.fail(error))),
  );

/** Puts the sidecar bytes back: null removes the sidecar. */
const restoreRaw = (docsRoot: string, abs: string, content: string | null): Effect.Effect<void, Unanswered> => {
  const fs = docsFs(docsRoot);
  if (content !== null) return attempt(() => fs.atomicWrite(abs, content));
  return attempt(() => fs.unlink(abs)).pipe(
    Effect.catchTag("Unanswered", (error) => (errnoCode(error) === "ENOENT" ? Effect.void : Effect.fail(error))),
  );
};

const prepareAnnotationMigrationsEffect = Effect.fn("prepareAnnotationMigrations")(function* (
  docsRoot: string,
  migrations: DocChangeSetAnnotationMigration[],
): Effect.fn.Return<PreparedAnnotationMigrations | { ok: false; status: number; detail: string }, Unanswered> {
  const prepared: PreparedAnnotationMigrations = [];
  for (const migration of migrations) {
    const abs = annotationsAbs(docsRoot, migration.fromDocPath);
    if (!abs) {
      return { ok: false, status: 400, detail: `Invalid docs path: ${migration.fromDocPath}` };
    }
    const read = yield* attempt(() => withPathLock(abs, () => readAnnotationsSidecar(docsRoot, abs)));
    if ("error" in read) return { ok: false, status: read.error.status, detail: read.error.detail };
    prepared.push({ migration, sourceAnnotations: read.annotations });
  }
  return prepared;
});

/** Capture sources before tree ops; merge deletes its source before migration. */
export async function prepareAnnotationMigrations(
  docsRoot: string,
  migrations: DocChangeSetAnnotationMigration[],
): Promise<PreparedAnnotationMigrations | { ok: false; status: number; detail: string }> {
  return runFacade(prepareAnnotationMigrationsEffect(docsRoot, migrations));
}

/** The migrations inside every lock: read each sidecar, move the annotations, validate, then write. */
const migrateLocked = Effect.fn("applyAnnotationMigrations")(function* (
  docsRoot: string,
  root: string,
  prepared: PreparedAnnotationMigrations,
  paths: Map<string, string>,
  lockPaths: string[],
): Effect.fn.Return<ApplyAnnotationMigrationsResult, Unanswered> {
  type State = { raw: string | null; annotations: AnnotationsDocument; changed: boolean };
  const states = new Map<string, State>();
  for (const abs of lockPaths) {
    const raw = yield* readRaw(docsRoot, abs);
    const read = yield* attempt(() => readAnnotationsSidecar(docsRoot, abs));
    if ("error" in read) return { ok: false, status: read.error.status, detail: read.error.detail };
    states.set(abs, { raw, annotations: read.annotations, changed: false });
  }
  const migratedAnnotationPaths = new Map<string, string>();
  for (const item of prepared) {
    const { migration } = item;
    const fromAbs = paths.get(migration.fromDocPath) as string;
    const toAbs = paths.get(migration.toDocPath) as string;
    const sourceState = states.get(fromAbs) as State;
    const destState = states.get(toAbs) as State;
    const idSet = new Set(migration.blockIds);
    const sourceDocument = sourceState.raw === null ? item.sourceAnnotations : sourceState.annotations;
    const moving = sourceDocument.annotations.filter((annotation) => {
      const blockId = annotationBlockId(annotation);
      return blockId !== null && idSet.has(blockId);
    });
    if (moving.length === 0) continue;
    const movingIds = new Set(moving.map((annotation) => annotation.id));
    const duplicate = destState.annotations.annotations.find(
      (annotation) => movingIds.has(annotation.id),
    );
    if (duplicate) {
      return {
        ok: false,
        status: 409,
        detail: `Annotation already exists in destination: ${duplicate.id}`,
      };
    }
    if (sourceState.raw !== null) {
      sourceState.annotations = {
        schemaVersion: 1,
        annotations: sourceState.annotations.annotations.filter((a) => !movingIds.has(a.id)),
      };
      sourceState.changed = true;
    }
    const moved = moving.map((annotation) => remapAnnotation(annotation, migration.remap));
    destState.annotations = {
      schemaVersion: 1,
      annotations: [...destState.annotations.annotations, ...moved],
    };
    destState.changed = true;
    for (const annotation of moved) migratedAnnotationPaths.set(annotation.id, migration.toDocPath);
  }
  const changedStates = [...states.entries()].filter(([, state]) => state.changed);
  for (const [, state] of changedStates) {
    const validated = validateAnnotationsDocument(state.annotations);
    if (!validated.ok) {
      return {
        ok: false,
        status: 422,
        detail: `Annotation migration failed schema validation: ${validated.issues
          .map((issue) => `${issue.path}: ${issue.message}`)
          .join("; ")}`,
      };
    }
    state.annotations = validated.document;
  }
  const writes = Effect.forEach(changedStates, ([abs, state]) => attempt(() => writeAnnotationsSidecar(docsRoot, abs, state.annotations)), { discard: true });
  const writeFailure = yield* writes.pipe(
    Effect.as(null),
    Effect.catchCause((cause) => Effect.gen(function* () {
      for (const [abs, state] of [...changedStates].reverse()) {
        yield* restoreRaw(docsRoot, abs, state.raw).pipe(Effect.ignore);
      }
      return messageOf(originalError(Cause.squash(cause)));
    })),
  );
  if (writeFailure !== null) return { ok: false, status: 500, detail: `Failed to write annotation migration: ${writeFailure}` };
  const files: AnnotationSidecarInverseFile[] = [];
  for (const [abs, state] of changedStates) {
    const after = yield* readRaw(docsRoot, abs);
    files.push({
      path: relative(root, abs).split(sep).join("/"),
      beforeContent: state.raw,
      hashAfterApply: after === null ? null : createContentHash(after),
    });
  }
  return { ok: true, files, migratedAnnotationPaths };
});

/** The answer to any failure of the locked migrations, defects included. */
function migrationFailed(cause: Cause.Cause<Unanswered>): ApplyAnnotationMigrationsResult {
  return { ok: false, status: 500, detail: `Failed to migrate annotations: ${messageOf(originalError(Cause.squash(cause)))}` };
}

/** Runs the locked migrations once, inside the locks, answering every failure. */
function runMigrations(
  docsRoot: string,
  root: string,
  prepared: PreparedAnnotationMigrations,
  paths: Map<string, string>,
  lockPaths: string[],
): Promise<ApplyAnnotationMigrationsResult> {
  return Effect.runPromise(migrateLocked(docsRoot, root, prepared, paths, lockPaths).pipe(
    Effect.catchCause((cause) => Effect.succeed(migrationFailed(cause))),
  ));
}

/** Apply every migration under one lexicographically ordered lock set. */
export async function applyAnnotationMigrations(
  docsRoot: string,
  prepared: PreparedAnnotationMigrations,
): Promise<ApplyAnnotationMigrationsResult> {
  if (prepared.length === 0) return { ok: true, files: [], migratedAnnotationPaths: new Map() };
  const root = resolve(docsRoot);
  const paths = new Map<string, string>();
  for (const { migration } of prepared) {
    for (const docPath of [migration.fromDocPath, migration.toDocPath]) {
      const abs = annotationsAbs(docsRoot, docPath);
      if (!abs || !abs.startsWith(`${root}${sep}`)) {
        return { ok: false, status: 400, detail: `Invalid docs path: ${docPath}` };
      }
      paths.set(docPath, abs);
    }
  }
  const lockPaths = [...new Set(paths.values())].sort((a, b) => a.localeCompare(b));
  return withOrderedLocks(lockPaths, () => runMigrations(docsRoot, root, prepared, paths, lockPaths));
}

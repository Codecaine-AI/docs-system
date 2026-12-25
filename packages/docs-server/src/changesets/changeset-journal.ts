import { join, relative, sep } from "node:path";

import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { canonicalPathKey, docsFs } from "@codecaine-ai/docs-index/safe-path";

import { validateDocDocument } from "@codecaine-ai/docs-model/doc-schema";

import { indexDocSourceBestEffort } from "../backlinks-cache";
import { normalizeBundlePath } from "../bundle";
import { listDocVersions, readDocVersionBytes, recordDocVersion, sha256Hex } from "../doc-history";
import { withPathLock } from "../path-mutex";
import {
  changeSetsDirectoryAbs,
  isValidChangeSetId,
  readChangeSetRecordEffect,
  writeChangeSetRecordEffect,
  type DocChangeSet,
  type DocChangeSetResolvedBy,
} from "./changesets-sidecar";
import { Cause, Console, Data, Effect, Schema } from "effect"

import { attempt, attemptSync, messageOf, originalError, runFacade, type Unanswered } from "./promise-boundary";

/**
 * The apply journal of one change-set accept: `.changesets/<id>.journal.json`.
 * acceptChangeSet writes it before its first page write, and marks each step
 * in it: each entry done after its page write, each tree op before it runs
 * (started) and after (done), the annotation moves before (started) and after
 * (done). A clean accept (applied, or rolled back in process) deletes it. A
 * journal left behind means the process stopped mid-apply; the docs server
 * recovers it at start, before any store write.
 *
 * The one rule of recovery: it puts back only what it can prove byte for byte
 * from the journal and the page history, and everything else becomes a
 * recorded `conflict` for a person. It never reports `applied` for a step it
 * cannot see finished.
 *
 * - Every step done (entries, tree ops, annotation moves): the record goes to
 *   `applied`, the journal goes.
 * - Otherwise each page goes back to its exact bytes before the apply (the
 *   history blob of its raw hash) when its live bytes are a version this
 *   change-set wrote; its proposal goes back to staged. A page move that ran
 *   goes back when the page is only at its destination and every link
 *   rewrite of the move back succeeds. The record stays `open`, and the next
 *   accept runs the whole change-set again.
 * - An entry on a page that a move brought to its path is put back at the path
 *   before the move (`homePath`), and only over bytes this change-set wrote at
 *   the entry's path: another page now at `homePath` is left as it is.
 * - Conflicts: a page someone changed since (live bytes this change-set never
 *   wrote), a create or delete that began, a move that cannot go back
 *   cleanly, and annotation moves that began but are not marked done (their
 *   sidecars' state is not in the journal). A conflict keeps the journal.
 * - The journal goes only when nothing is left to put back; a recovery that
 *   stops part way runs again at the next start and ends the same way. A move
 *   back is marked before its rename, so one stopped inside is a conflict.
 * - A declined change-set is never reopened: its journal just goes. A journal
 *   whose owner process still runs (same pid and start time) is skipped.
 * - An accept's own rollback marks the journal `rollingBack` before its first
 *   undo: such a journal is never answered applied, and a page move found only
 *   at its source is a conflict. An all-done journal is answered applied only
 *   when the live pages, the proposals and the moves prove it.
 * - While a journal is kept, accept answers 409: the recorded conflict stays
 *   until a person resolves it (a reject drops the journal).
 */

export const ChangeSetJournalEntry = Schema.Struct({
  docPath: Schema.mutableKey(Schema.String),
  /** The page's path before the apply, when a page move of the change-set brings it to `docPath`. */
  homePath: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  proposalId: Schema.mutableKey(Schema.String),
  /** The page hash the proposal was staged on (docs_read form). */
  baseHash: Schema.mutableKey(Schema.NullOr(Schema.String)),
  /** SHA-256 of the raw doc.json bytes before the apply; null for a page that did not exist. */
  beforeHash: Schema.mutableKey(Schema.NullOr(Schema.String)),
  done: Schema.mutableKey(Schema.Boolean),
  /** Accepted before this apply began: recovery leaves its page and proposal alone. */
  preAccepted: Schema.mutableKey(Schema.optionalKey(Schema.Boolean))
})
export type ChangeSetJournalEntry = typeof ChangeSetJournalEntry.Type

// Port note (S-STRUCT): ChangeSetJournal stays a TypeScript type: it uses the imported type DocChangeSetResolvedBy.
export type ChangeSetJournal = {
  id: string;
  startedAt: string;
  resolvedBy: DocChangeSetResolvedBy;
  entries: ChangeSetJournalEntry[];
  /** Indexes into the record's treeOps that ran. */
  treeOpsDone: number[];
  /** Indexes into the record's treeOps whose run began (written before each op runs). */
  treeOpsStarted?: number[];
  /** Indexes of page moves whose move back a recovery began (written before the rename back). */
  moveBackStarted?: number[];
  /** Indexes of page moves whose move back finished with every link rewrite (written right after). */
  moveBackDone?: number[];
  /**
   * The process that writes this journal, with its start time as `ps` reports it: a recovery in another process skips
   * the journal only while a process with that pid AND that start time runs (a reused pid is not the owner).
   */
  owner?: { pid: number; startedAt: string; processStart?: string };
  /** The accept's in-process rollback began (written before its first undo): recovery never reports it applied. */
  rollingBack?: boolean;
  /** The annotation moves began (written before applyAnnotationMigrations runs). */
  migrationsStarted?: boolean;
  /** The annotation moves ran (applyAnnotationMigrations). Absent in a journal from before it: read as false. */
  migrationsDone?: boolean;
};

export function changeSetWriterName(id: string): string {
  return `changeset ${id}`;
}

export function changeSetJournalAbs(docsRoot: string, id: string): string | null {
  if (!isValidChangeSetId(id)) return null;
  return join(changeSetsDirectoryAbs(docsRoot), `${id}.journal.json`);
}

export function isChangeSetJournalFileName(name: string): boolean {
  return name.endsWith(".journal.json");
}

/** A journal whose id is not a change-set id: it has no path, so it is never written. */
export class InvalidChangeSetJournalId extends Data.TaggedError("InvalidChangeSetJournalId")<{ readonly id: string; readonly message: string }> {}

export const writeChangeSetJournalEffect = Effect.fn("writeChangeSetJournal")(function* (docsRoot: string, journal: ChangeSetJournal) {
  const abs = changeSetJournalAbs(docsRoot, journal.id);
  if (!abs) return yield* new InvalidChangeSetJournalId({ id: journal.id, message: `Invalid change-set id: ${journal.id}` });
  yield* attempt(() => docsFs(docsRoot).atomicWrite(abs, `${JSON.stringify(journal, null, 2)}\n`));
});

export async function writeChangeSetJournal(docsRoot: string, journal: ChangeSetJournal): Promise<void> {
  return runFacade(writeChangeSetJournalEffect(docsRoot, journal));
}

export const deleteChangeSetJournalEffect = Effect.fn("deleteChangeSetJournal")(function* (docsRoot: string, id: string) {
  const abs = changeSetJournalAbs(docsRoot, id);
  if (!abs) return;
  yield* attempt(() => docsFs(docsRoot).rm(abs, { force: true }));
});

export async function deleteChangeSetJournal(docsRoot: string, id: string): Promise<void> {
  return runFacade(deleteChangeSetJournalEffect(docsRoot, id));
}

function isJournal(value: unknown): value is ChangeSetJournal {
  if (!value || typeof value !== "object") return false;
  const journal = value as Record<string, unknown>;
  return typeof journal.id === "string" &&
    typeof journal.startedAt === "string" &&
    typeof journal.resolvedBy === "string" &&
    Array.isArray(journal.entries) &&
    Array.isArray(journal.treeOpsDone);
}

export const ChangeSetRecovery = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  outcome: Schema.mutableKey(Schema.Literals(["applied", "restored", "conflict", "skipped"])),
  detail: Schema.mutableKey(Schema.optionalKey(Schema.String))
})
export type ChangeSetRecovery = typeof ChangeSetRecovery.Type

/** The validated document of `bytes`, or null when they are not a valid doc.json. */
function validDocument(bytes: Buffer) {
  try {
    return validateDocDocument(JSON.parse(bytes.toString("utf8")));
  } catch {
    return null;
  }
}

/** The locked part of restorePage: compare, then put the page back with its history first. */
const restorePageLocked = Effect.fn("restorePage")(function* (
  docsRoot: string,
  id: string,
  entry: ChangeSetJournalEntry,
  jsonAbs: string,
): Effect.fn.Return<string | undefined, Unanswered> {
  const fs = docsFs(docsRoot);
  const live = yield* attempt(() => fs.readFile(jsonAbs)).pipe(Effect.orElseSucceed((): Buffer | null => null));
  const liveHash = live === null ? null : sha256Hex(live);
  if (liveHash === entry.beforeHash) return undefined;
  const docPath = entry.homePath ?? entry.docPath;
  const pagePath = normalizeBundlePath(docPath);
  // The live bytes are this change-set's when this change-set recorded a version with them. Not "the newest
  // version": a recovery stopped after it recorded the base bytes (as `recovered`) and before the page write
  // must finish on the next start, so the check holds however often recovery runs. The versions are under the path
  // the apply wrote them at (the entry's own), so a page the apply created at homePath is never taken for this one.
  const owned = (yield* attempt(() => listDocVersions(docsRoot, normalizeBundlePath(entry.docPath)))).some(
    (version) => version.writer === changeSetWriterName(id) && version.hash === liveHash,
  );
  if (!owned) {
    return `${docPath} changed after the interrupted apply; it was left as it is.`;
  }
  const beforeHash = entry.beforeHash;
  if (beforeHash === null) return `${docPath} did not exist before the apply; it was left as it is.`;
  const before = yield* attempt(() => readDocVersionBytes(docsRoot, beforeHash));
  if (!before) return `The history has no bytes for ${docPath} at ${beforeHash}.`;
  yield* attempt(() => recordDocVersion(docsRoot, pagePath, before, { writer: "recovered", ops: null, previous: live }));
  yield* attempt(() => fs.atomicWrite(jsonAbs, before));
  // The backlinks index read the applied page: it gets the put-back page before recovery reports done.
  const validated = validDocument(before);
  if (validated?.ok) yield* attempt(() => indexDocSourceBestEffort(docsRoot, relative(docsRoot, jsonAbs).split(sep).join("/"), validated.document));
  return undefined;
});

/**
 * Puts one page back to its exact bytes before the apply (the history blob of `beforeHash`), when its live bytes are
 * this change-set's. A page already at those bytes is left alone, so a rerun is a no-op. Undefined on success, else
 * why it could not.
 */
export async function restorePage(docsRoot: string, id: string, entry: ChangeSetJournalEntry): Promise<string | undefined> {
  const docPath = entry.homePath ?? entry.docPath;
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, docPath);
  if (!jsonAbs) return `Invalid docs path: ${docPath}`;
  // The lock is the Promise path mutex: the facade runs the locked Effect once inside it.
  return withPathLock(jsonAbs, () => runFacade(restorePageLocked(docsRoot, id, entry, jsonAbs)));
}

/** True when the docs root can read `abs`. */
const readable = (docsRoot: string, abs: string): Effect.Effect<boolean> =>
  attempt(() => docsFs(docsRoot).readFile(abs)).pipe(Effect.as(true), Effect.orElseSucceed(() => false));

/** Moves a page an interrupted apply moved back to where it was. Undefined when it is back (or never moved). */
const moveBack = Effect.fn("moveBack")(function* (
  docsRoot: string,
  from: string,
  to: string,
  begunBefore: boolean,
  markStarted: Effect.Effect<string | undefined>,
): Effect.fn.Return<string | undefined, Unanswered> {
  const fromJson = resolveDocBundleJsonPath(docsRoot, from);
  const toJson = resolveDocBundleJsonPath(docsRoot, to);
  if (!fromJson || !toJson) return `Invalid docs path in a page move: ${from} -> ${to}`;
  const atFrom = yield* readable(docsRoot, fromJson);
  const atTo = yield* readable(docsRoot, toJson);
  if (atFrom && !atTo) {
    // Only at its source: never moved, or a move back an earlier recovery began. That one may have stopped between
    // the rename back and its link rewrites, which the journal cannot prove done: a person checks the links.
    return begunBefore
      ? `A recovery moved ${to} back to ${from} and stopped before it could finish; links to ${to} may still point there. A person must check them.`
      : undefined;
  }
  if (!atFrom && atTo) {
    // Marked before the rename back, so a stop inside the move back is seen at the next start.
    const unmarked = yield* markStarted;
    if (unmarked) return unmarked;
    const { moveDocWithRewrites } = yield* attempt(() => import("../move-doc-with-rewrites"));
    const moved = yield* attempt(() => moveDocWithRewrites(docsRoot, to, from)).pipe(
      Effect.catchTag("Unanswered", (error) => Effect.succeed({ ok: false as const, detail: messageOf(error.cause) })),
    );
    if (!moved.ok) return `${to} could not move back to ${from}: ${moved.detail}`;
    // The page is back, but a link rewrite that failed leaves a referrer pointing at the wrong place.
    if (moved.failures.length > 0) {
      return `${to} moved back to ${from}, but ${moved.failures.length} link rewrite(s) failed: ${moved.failures.map((failure) => `${failure.sourcePath} (${failure.reason})`).join(", ")}. A person must fix those links.`;
    }
    return undefined;
  }
  return `The page move ${from} -> ${to} stopped part way; a person must check both paths.`;
});

/** The start time of a running process as `ps -o lstart=` prints it, or null when no such process runs. */
export function processStartStamp(pid: number): string | null {
  try {
    const run = Bun.spawnSync(["ps", "-o", "lstart=", "-p", String(pid)], { stdout: "pipe", stderr: "ignore" });
    const text = run.stdout.toString().trim();
    return run.exitCode === 0 && text ? text : null;
  } catch {
    return null;
  }
}

let ownStart: string | null | undefined;
/** This process's start stamp (cached): the journal's owner mark. */
export function ownProcessStart(): string | null {
  if (ownStart === undefined) ownStart = processStartStamp(process.pid);
  return ownStart;
}

/** True while the journal's owner runs: the same pid with the same start time. A journal with no start stamp: never. */
function ownerAlive(owner: { pid: number; processStart?: string }): boolean {
  if (!owner.processStart) return false;
  return processStartStamp(owner.pid) === owner.processStart;
}

/**
 * Before recovery calls a journal applied: every entry this apply wrote holds bytes this change-set wrote with its
 * proposal accepted, and every page move is at its destination only. A failed final write followed by a rollback
 * leaves a journal with every step marked done and the pages put back; this check refuses to call that applied.
 */
const appliedProven = Effect.fn("appliedProven")(function* (docsRoot: string, id: string, journal: ChangeSetJournal, record: DocChangeSet) {
  for (const entry of journal.entries) {
    if (entry.preAccepted) continue;
    const jsonAbs = resolveDocBundleJsonPath(docsRoot, entry.docPath);
    if (!jsonAbs) return false;
    const live = yield* attempt(() => docsFs(docsRoot).readFile(jsonAbs)).pipe(Effect.orElseSucceed(() => null));
    if (!live) return false;
    const hash = sha256Hex(live);
    const versions = yield* attempt(() => listDocVersions(docsRoot, normalizeBundlePath(entry.docPath))).pipe(Effect.orElseSucceed(() => []));
    if (!versions.some((version) => version.writer === changeSetWriterName(id) && version.hash === hash)) return false;
    const listed = yield* getProposalStatus(docsRoot, entry.docPath, entry.proposalId);
    if (listed !== "accepted") return false;
  }
  for (const op of record.treeOps) {
    if (op.kind !== "move-doc") continue;
    const there = (path: string): Effect.Effect<boolean> => {
      const abs = resolveDocBundleJsonPath(docsRoot, path);
      return abs ? readable(docsRoot, abs) : Effect.succeed(false);
    };
    if ((yield* there(op.from)) || !(yield* there(op.to))) return false;
  }
  return true;
});

/** The status of one proposal in its sidecar, or null when the sidecar or the proposal cannot be read. */
const getProposalStatus = (docsRoot: string, docPath: string, proposalId: string): Effect.Effect<string | null> => {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, docPath);
  if (!jsonAbs) return Effect.succeed(null);
  return attempt(() => docsFs(docsRoot).readFile(join(jsonAbs, "..", "proposals.json"), "utf8")).pipe(
    Effect.flatMap((text) => attemptSync(() => JSON.parse(text) as { proposals?: Array<{ id?: string; status?: string }> })),
    Effect.flatMap((parsed) => attemptSync(() => parsed.proposals?.find((proposal) => proposal.id === proposalId)?.status ?? null)),
    Effect.orElseSucceed(() => null),
  );
};

/** The locked part of reopenProposalFile. Every failure, a malformed sidecar included, is answered as why. */
const reopenProposalLocked = (docsRoot: string, docPath: string, proposalId: string, sidecarAbs: string): Effect.Effect<string | undefined> => {
  const fs = docsFs(docsRoot);
  return Effect.gen(function* (): Effect.fn.Return<string | undefined, Unanswered> {
    const text = yield* attempt(() => fs.readFile(sidecarAbs, "utf8"));
    const parsed = (yield* attemptSync(() => JSON.parse(text))) as { proposals?: Array<Record<string, unknown>> };
    if (!Array.isArray(parsed.proposals)) return `Proposals sidecar failed schema validation: ${docPath}`;
    let changed = false;
    const proposals = parsed.proposals.map((proposal) => {
      if (proposal?.id !== proposalId || proposal.status !== "accepted") return proposal;
      changed = true;
      const reopened = { ...proposal, status: "staged" };
      delete (reopened as Record<string, unknown>).resolvedAt;
      return reopened;
    });
    if (changed) yield* attempt(() => fs.atomicWrite(sidecarAbs, `${JSON.stringify({ ...parsed, proposals }, null, 2)}\n`));
    return undefined;
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.succeed(`Could not reopen proposal ${proposalId} of ${docPath}: ${messageOf(originalError(Cause.squash(cause)))}`)),
  );
};

/** Sets one accepted proposal back to staged, so the next accept applies it again. */
function reopenProposalFile(docsRoot: string, docPath: string, proposalId: string): Effect.Effect<string | undefined, Unanswered> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, docPath);
  if (!jsonAbs) return Effect.succeed(`Invalid docs path: ${docPath}`);
  const sidecarAbs = join(jsonAbs, "..", "proposals.json");
  return attempt(() => withSidecarLock(sidecarAbs, reopenProposalLocked(docsRoot, docPath, proposalId, sidecarAbs)));
}

/** Runs `locked` once under the Promise path mutex of `abs`. */
function withSidecarLock<A>(abs: string, locked: Effect.Effect<A>): Promise<A> {
  return withPathLock(abs, () => Effect.runPromise(locked));
}

/** Recovers one journal (see the module comment). */
export const recoverChangeSetJournalEffect = Effect.fn("recoverChangeSetJournal")(function* (
  docsRoot: string,
  id: string,
): Effect.fn.Return<ChangeSetRecovery, Unanswered> {
  const abs = changeSetJournalAbs(docsRoot, id);
  if (!abs) return { id, outcome: "skipped", detail: "invalid id" };
  const read = yield* attempt(() => docsFs(docsRoot).readFile(abs, "utf8")).pipe(
    Effect.flatMap((text) => attemptSync((): unknown => JSON.parse(text))),
    Effect.map((journal) => ({ journal })),
    Effect.catchTag("Unanswered", (error) => Effect.succeed({ unreadable: messageOf(error.cause) })),
  );
  if ("unreadable" in read) return { id, outcome: "skipped", detail: `unreadable journal: ${read.unreadable}` };
  const journal = read.journal;
  if (!isJournal(journal) || journal.id !== id) return { id, outcome: "skipped", detail: "the journal failed schema validation" };
  const loaded = yield* readChangeSetRecordEffect(docsRoot, id);
  if (!loaded.ok) return { id, outcome: "skipped", detail: loaded.detail };
  const record = loaded.changeset;
  const now = new Date().toISOString();

  // A live apply in another process owns this journal: its own rollback or finish handles it.
  if (journal.owner && journal.owner.pid !== process.pid && ownerAlive(journal.owner)) {
    return { id, outcome: "skipped", detail: `the apply of process ${journal.owner.pid} is still running` };
  }
  if (record.status === "applied") {
    yield* deleteChangeSetJournalEffect(docsRoot, id);
    return { id, outcome: "applied" };
  }
  // A declined change-set stays declined: a person rejected it, and its conflict is already on record.
  if (record.status === "declined") {
    yield* deleteChangeSetJournalEffect(docsRoot, id);
    return { id, outcome: "skipped", detail: "declined" };
  }
  // Every step, the annotation moves included: a stop after the last page write and before the moves is not done.
  const allDone = journal.entries.every((entry) => entry.done) &&
    journal.treeOpsDone.length === record.treeOps.length &&
    (journal.migrationsDone === true || (record.annotationMigrations ?? []).length === 0);
  // A rollback that began is never an apply, and an all-done journal is applied only when the disk shows it.
  if (allDone && journal.rollingBack !== true && (yield* appliedProven(docsRoot, id, journal, record))) {
    const applied: DocChangeSet = { ...record, status: "applied", resolvedAt: now, resolvedBy: journal.resolvedBy };
    delete applied.conflict;
    const written = yield* writeChangeSetRecordEffect(docsRoot, applied);
    if (!written.ok) return { id, outcome: "skipped", detail: written.detail };
    yield* deleteChangeSetJournalEffect(docsRoot, id);
    return { id, outcome: "applied" };
  }

  const problems: string[] = [];
  // Tree ops that began, last first. A page move goes back (with its link rewrites) when the page is only at its
  // destination; a create or a delete needs a person.
  const started = [...new Set([...(journal.treeOpsStarted ?? []), ...journal.treeOpsDone])].sort((a, b) => b - a);
  for (const index of started) {
    const op = record.treeOps[index];
    if (!op) continue;
    if (op.kind === "move-doc") {
      if ((journal.moveBackDone ?? []).includes(index)) continue;
      // A rollback that began may have stopped inside its own move back (after the rename, before the link
      // rewrites): a page only at its source then proves nothing, as after a recovery's own move back.
      const begunBefore = (journal.moveBackStarted ?? []).includes(index) || journal.rollingBack === true;
      const markStarted = Effect.suspend((): Effect.Effect<string | undefined> => {
        if (begunBefore) return Effect.succeed(undefined);
        journal.moveBackStarted = [...(journal.moveBackStarted ?? []), index];
        return writeChangeSetJournalEffect(docsRoot, journal).pipe(
          Effect.as(undefined),
          Effect.catch((error) =>
            Effect.succeed(`The move back of ${op.to} could not be journaled: ${messageOf(originalError(error))}`)),
        );
      });
      const detail = yield* moveBack(docsRoot, op.from, op.to, begunBefore, markStarted);
      if (detail) {
        problems.push(detail);
      } else {
        // Done, links included: a later start after a stop elsewhere in this recovery skips it.
        journal.moveBackDone = [...(journal.moveBackDone ?? []), index];
        yield* writeChangeSetJournalEffect(docsRoot, journal).pipe(Effect.ignore);
      }
    } else {
      problems.push(`A ${op.kind} of ${op.docPath} ran before the stop; a person must check it.`);
    }
  }
  if (journal.migrationsStarted === true && journal.migrationsDone !== true) {
    problems.push("The annotation moves began before the stop; their sidecars are not in the journal, so a person must check the annotations.");
  }
  for (const entry of [...journal.entries].reverse()) {
    if (entry.preAccepted) continue;
    const detail = yield* attempt(() => restorePage(docsRoot, id, entry));
    if (detail) {
      problems.push(detail);
      continue;
    }
    const reopened = yield* reopenProposalFile(docsRoot, entry.homePath ?? entry.docPath, entry.proposalId);
    if (reopened) problems.push(reopened);
  }
  const kept: DocChangeSet = { ...record, status: "open" };
  if (problems.length > 0) {
    kept.conflict = {
      at: now,
      detail: `An apply stopped part way, and recovery could not put every page back: ${problems.join(" ")}`,
      pages: journal.entries.flatMap((entry) => entry.baseHash === null ? [] : [{
        docPath: entry.docPath,
        baseHash: entry.baseHash,
        liveHash: null,
      }]),
    };
  }
  const written = yield* writeChangeSetRecordEffect(docsRoot, kept);
  if (!written.ok) return { id, outcome: "skipped", detail: written.detail };
  // The journal goes only once every page is back: a recovery that could not finish runs again at the next start.
  if (problems.length === 0) yield* deleteChangeSetJournalEffect(docsRoot, id);
  return problems.length > 0 ? { id, outcome: "conflict", detail: problems.join(" ") } : { id, outcome: "restored" };
});

/** Recovers one journal (see the module comment). */
export async function recoverChangeSetJournal(docsRoot: string, id: string): Promise<ChangeSetRecovery> {
  return runFacade(recoverChangeSetJournalEffect(docsRoot, id));
}

/** Recovers every journal under `.changesets/`. Logs one line per journal. */
const recoverChangeSetJournalsEffect = Effect.fn("recoverChangeSetJournals")(function* (docsRoot: string) {
  const listed = yield* attempt(() => docsFs(docsRoot).readdirEntries(changeSetsDirectoryAbs(docsRoot))).pipe(
    Effect.map((entries) => entries
      .filter((entry) => entry.isFile() && isChangeSetJournalFileName(entry.name))
      .map((entry) => entry.name)),
    Effect.orElseSucceed(() => null),
  );
  if (listed === null) return [];
  const results: ChangeSetRecovery[] = [];
  for (const name of listed.sort()) {
    const id = name.slice(0, -".journal.json".length);
    const result = yield* recoverChangeSetJournalEffect(docsRoot, id);
    yield* Console.error(`[docs-changesets] recovered the apply journal of ${id}: ${result.outcome}${result.detail ? ` (${result.detail})` : ""}`);
    results.push(result);
  }
  return results;
});

/** Recovers every journal under `.changesets/`. Logs one line per journal. */
export async function recoverChangeSetJournals(docsRoot: string): Promise<ChangeSetRecovery[]> {
  return runFacade(recoverChangeSetJournalsEffect(docsRoot));
}

const recoveries = new Map<string, Promise<ChangeSetRecovery[]>>();

/** Runs journal recovery once per docs root in this process (the docs server start). Never rejects. */
export function ensureChangeSetRecovery(docsRoot: string): Promise<ChangeSetRecovery[]> {
  const key = canonicalPathKey(docsRoot);
  let pending = recoveries.get(key);
  if (!pending) {
    pending = recoverChangeSetJournals(docsRoot).catch((error: unknown) => {
      console.error(`[docs-changesets] journal recovery failed: ${error instanceof Error ? error.message : String(error)}`);
      return [];
    });
    recoveries.set(key, pending);
  }
  return pending;
}

import { join } from "node:path";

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
  readChangeSetRecord,
  writeChangeSetRecord,
  type DocChangeSet,
  type DocChangeSetResolvedBy,
} from "./changesets-sidecar";
import { Schema } from "effect"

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

// TODO(port:S-STRUCT) ChangeSetJournal stays a TypeScript type: it uses the imported type DocChangeSetResolvedBy.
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

// TODO(port:A-FN): writeChangeSetJournal: convertible: no await or throw in try, no runner in reach, no returned Promise
export async function writeChangeSetJournal(docsRoot: string, journal: ChangeSetJournal): Promise<void> {
  const abs = changeSetJournalAbs(docsRoot, journal.id);
  if (!abs) throw new Error(`Invalid change-set id: ${journal.id}`);
  await docsFs(docsRoot).atomicWrite(abs, `${JSON.stringify(journal, null, 2)}\n`);
}

// TODO(port:A-FN): deleteChangeSetJournal: convertible: no await or throw in try, no runner in reach, no returned Promise
export async function deleteChangeSetJournal(docsRoot: string, id: string): Promise<void> {
  const abs = changeSetJournalAbs(docsRoot, id);
  if (!abs) return;
  await docsFs(docsRoot).rm(abs, { force: true });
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

// TODO(port:A-FN): restorePage: it returns `withPathLock(jsonAbs, async () => { const fs ...`, which may be a Promise
/**
 * Puts one page back to its exact bytes before the apply (the history blob of `beforeHash`), when its live bytes are
 * this change-set's. A page already at those bytes is left alone, so a rerun is a no-op. Undefined on success, else
 * why it could not.
 */
export async function restorePage(docsRoot: string, id: string, entry: ChangeSetJournalEntry): Promise<string | undefined> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, entry.docPath);
  if (!jsonAbs) return `Invalid docs path: ${entry.docPath}`;
  // TODO(port:A-CALLBACK): withPathLock callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  return withPathLock(jsonAbs, async () => {
    const fs = docsFs(docsRoot);
    let live: Buffer | null;
    try {
      live = await fs.readFile(jsonAbs);
    } catch {
      live = null;
    }
    const liveHash = live === null ? null : sha256Hex(live);
    if (liveHash === entry.beforeHash) return undefined;
    const pagePath = normalizeBundlePath(entry.docPath);
    // The live bytes are this change-set's when this change-set recorded a version with them. Not "the newest
    // version": a recovery stopped after it recorded the base bytes (as `recovered`) and before the page write
    // must finish on the next start, so the check holds however often recovery runs.
    const owned = (await listDocVersions(docsRoot, pagePath)).some(
      (version) => version.writer === changeSetWriterName(id) && version.hash === liveHash,
    );
    if (!owned) {
      return `${entry.docPath} changed after the interrupted apply; it was left as it is.`;
    }
    if (entry.beforeHash === null) return `${entry.docPath} did not exist before the apply; it was left as it is.`;
    const before = await readDocVersionBytes(docsRoot, entry.beforeHash);
    if (!before) return `The history has no bytes for ${entry.docPath} at ${entry.beforeHash}.`;
    await recordDocVersion(docsRoot, pagePath, before, { writer: "recovered", ops: null, previous: live });
    await fs.atomicWrite(jsonAbs, before);
    // The backlinks index read the applied page: it gets the put-back page before recovery reports done.
    const validated = (() => {
      try {
        return validateDocDocument(JSON.parse(before.toString("utf8")));
      } catch {
        return null;
      }
    })();
    if (validated?.ok) await indexDocSourceBestEffort(docsRoot, `${pagePath}/doc.json`, validated.document);
    return undefined;
  });
}

// TODO(port:A-FN): moveBack: convertible: no await or throw in try, no runner in reach, no returned Promise
/** Moves a page an interrupted apply moved back to where it was. Undefined when it is back (or never moved). */
async function moveBack(
  docsRoot: string,
  from: string,
  to: string,
  begunBefore: boolean,
  markStarted: () => Promise<string | undefined>,
): Promise<string | undefined> {
  const fromJson = resolveDocBundleJsonPath(docsRoot, from);
  const toJson = resolveDocBundleJsonPath(docsRoot, to);
  if (!fromJson || !toJson) return `Invalid docs path in a page move: ${from} -> ${to}`;
  const there = (abs: string) => docsFs(docsRoot).readFile(abs).then(() => true, () => false);
  const atFrom = await there(fromJson);
  const atTo = await there(toJson);
  if (atFrom && !atTo) {
    // Only at its source: never moved, or a move back an earlier recovery began. That one may have stopped between
    // the rename back and its link rewrites, which the journal cannot prove done: a person checks the links.
    return begunBefore
      ? `A recovery moved ${to} back to ${from} and stopped before it could finish; links to ${to} may still point there. A person must check them.`
      : undefined;
  }
  if (!atFrom && atTo) {
    // Marked before the rename back, so a stop inside the move back is seen at the next start.
    const unmarked = await markStarted();
    if (unmarked) return unmarked;
    const { moveDocWithRewrites } = await import("../move-doc-with-rewrites");
    const moved = await moveDocWithRewrites(docsRoot, to, from).catch((error: unknown) => ({ ok: false as const, detail: error instanceof Error ? error.message : String(error) }));
    if (!moved.ok) return `${to} could not move back to ${from}: ${moved.detail}`;
    // The page is back, but a link rewrite that failed leaves a referrer pointing at the wrong place.
    if (moved.failures.length > 0) {
      return `${to} moved back to ${from}, but ${moved.failures.length} link rewrite(s) failed: ${moved.failures.map((failure) => `${failure.sourcePath} (${failure.reason})`).join(", ")}. A person must fix those links.`;
    }
    return undefined;
  }
  return `The page move ${from} -> ${to} stopped part way; a person must check both paths.`;
}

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

// TODO(port:A-FN): appliedProven: convertible: no await or throw in try, no runner in reach, no returned Promise
/**
 * Before recovery calls a journal applied: every entry this apply wrote holds bytes this change-set wrote with its
 * proposal accepted, and every page move is at its destination only. A failed final write followed by a rollback
 * leaves a journal with every step marked done and the pages put back; this check refuses to call that applied.
 */
async function appliedProven(docsRoot: string, id: string, journal: ChangeSetJournal, record: DocChangeSet): Promise<boolean> {
  for (const entry of journal.entries) {
    if (entry.preAccepted) continue;
    const jsonAbs = resolveDocBundleJsonPath(docsRoot, entry.docPath);
    if (!jsonAbs) return false;
    const live = await docsFs(docsRoot).readFile(jsonAbs).catch(() => null);
    if (!live) return false;
    const hash = sha256Hex(live);
    const versions = await listDocVersions(docsRoot, normalizeBundlePath(entry.docPath)).catch(() => []);
    if (!versions.some((version) => version.writer === changeSetWriterName(id) && version.hash === hash)) return false;
    const listed = await getProposalStatus(docsRoot, entry.docPath, entry.proposalId);
    if (listed !== "accepted") return false;
  }
  for (const op of record.treeOps) {
    if (op.kind !== "move-doc") continue;
    // TODO(port:A-CALLBACK): there: it returns `abs ? docsFs(docsRoot).readFile(abs).then(() ...`, which may be a Promise
    const there = async (path: string) => {
      const abs = resolveDocBundleJsonPath(docsRoot, path);
      return abs ? docsFs(docsRoot).readFile(abs).then(() => true, () => false) : false;
    };
    if ((await there(op.from)) || !(await there(op.to))) return false;
  }
  return true;
}

// TODO(port:A-FN): getProposalStatus: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function getProposalStatus(docsRoot: string, docPath: string, proposalId: string): Promise<string | null> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, docPath);
  if (!jsonAbs) return null;
  try {
    const parsed = JSON.parse(await docsFs(docsRoot).readFile(join(jsonAbs, "..", "proposals.json"), "utf8")) as { proposals?: Array<{ id?: string; status?: string }> };
    return parsed.proposals?.find((proposal) => proposal.id === proposalId)?.status ?? null;
  } catch {
    return null;
  }
}

// TODO(port:A-FN): reopenProposalFile: it returns `withPathLock(sidecarAbs, async () => { const ...`, which may be a Promise
/** Sets one accepted proposal back to staged, so the next accept applies it again. */
async function reopenProposalFile(docsRoot: string, docPath: string, proposalId: string): Promise<string | undefined> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, docPath);
  if (!jsonAbs) return `Invalid docs path: ${docPath}`;
  const sidecarAbs = join(jsonAbs, "..", "proposals.json");
  // TODO(port:A-CALLBACK): withPathLock callback: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
  return withPathLock(sidecarAbs, async () => {
    const fs = docsFs(docsRoot);
    try {
      const parsed = JSON.parse(await fs.readFile(sidecarAbs, "utf8")) as { proposals?: Array<Record<string, unknown>> };
      if (!Array.isArray(parsed.proposals)) return `Proposals sidecar failed schema validation: ${docPath}`;
      let changed = false;
      const proposals = parsed.proposals.map((proposal) => {
        if (proposal?.id !== proposalId || proposal.status !== "accepted") return proposal;
        changed = true;
        const reopened = { ...proposal, status: "staged" };
        delete (reopened as Record<string, unknown>).resolvedAt;
        return reopened;
      });
      if (changed) await fs.atomicWrite(sidecarAbs, `${JSON.stringify({ ...parsed, proposals }, null, 2)}\n`);
      return undefined;
    } catch (error) {
      return `Could not reopen proposal ${proposalId} of ${docPath}: ${error instanceof Error ? error.message : String(error)}`;
    }
  });
}

// TODO(port:A-FN): recoverChangeSetJournal: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Recovers one journal (see the module comment). */
export async function recoverChangeSetJournal(docsRoot: string, id: string): Promise<ChangeSetRecovery> {
  const abs = changeSetJournalAbs(docsRoot, id);
  if (!abs) return { id, outcome: "skipped", detail: "invalid id" };
  let journal: unknown;
  try {
    journal = JSON.parse(await docsFs(docsRoot).readFile(abs, "utf8"));
  } catch (error) {
    return { id, outcome: "skipped", detail: `unreadable journal: ${error instanceof Error ? error.message : String(error)}` };
  }
  if (!isJournal(journal) || journal.id !== id) return { id, outcome: "skipped", detail: "the journal failed schema validation" };
  const loaded = await readChangeSetRecord(docsRoot, id);
  if (!loaded.ok) return { id, outcome: "skipped", detail: loaded.detail };
  const record = loaded.changeset;
  const now = new Date().toISOString();

  // A live apply in another process owns this journal: its own rollback or finish handles it.
  if (journal.owner && journal.owner.pid !== process.pid && ownerAlive(journal.owner)) {
    return { id, outcome: "skipped", detail: `the apply of process ${journal.owner.pid} is still running` };
  }
  if (record.status === "applied") {
    await deleteChangeSetJournal(docsRoot, id);
    return { id, outcome: "applied" };
  }
  // A declined change-set stays declined: a person rejected it, and its conflict is already on record.
  if (record.status === "declined") {
    await deleteChangeSetJournal(docsRoot, id);
    return { id, outcome: "skipped", detail: "declined" };
  }
  // Every step, the annotation moves included: a stop after the last page write and before the moves is not done.
  const allDone = journal.entries.every((entry) => entry.done) &&
    journal.treeOpsDone.length === record.treeOps.length &&
    (journal.migrationsDone === true || (record.annotationMigrations ?? []).length === 0);
  // A rollback that began is never an apply, and an all-done journal is applied only when the disk shows it.
  if (allDone && journal.rollingBack !== true && (await appliedProven(docsRoot, id, journal, record))) {
    const applied: DocChangeSet = { ...record, status: "applied", resolvedAt: now, resolvedBy: journal.resolvedBy };
    delete applied.conflict;
    const written = await writeChangeSetRecord(docsRoot, applied);
    if (!written.ok) return { id, outcome: "skipped", detail: written.detail };
    await deleteChangeSetJournal(docsRoot, id);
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
      // TODO(port:A-CALLBACK): markStarted: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
      const markStarted = async (): Promise<string | undefined> => {
        if (begunBefore) return undefined;
        journal.moveBackStarted = [...(journal.moveBackStarted ?? []), index];
        try {
          await writeChangeSetJournal(docsRoot, journal);
          return undefined;
        } catch (error) {
          return `The move back of ${op.to} could not be journaled: ${error instanceof Error ? error.message : String(error)}`;
        }
      };
      const detail = await moveBack(docsRoot, op.from, op.to, begunBefore, markStarted);
      if (detail) {
        problems.push(detail);
      } else {
        // Done, links included: a later start after a stop elsewhere in this recovery skips it.
        journal.moveBackDone = [...(journal.moveBackDone ?? []), index];
        await writeChangeSetJournal(docsRoot, journal).catch(() => undefined);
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
    const detail = await restorePage(docsRoot, id, entry);
    if (detail) {
      problems.push(detail);
      continue;
    }
    const reopened = await reopenProposalFile(docsRoot, entry.docPath, entry.proposalId);
    if (reopened) problems.push(reopened);
  }
  const kept: DocChangeSet = { ...record, status: "open" };
  if (problems.length > 0) {
    kept.conflict = {
      at: now,
      detail: `An apply stopped part way, and recovery could not put every page back: ${problems.join(" ")}`,
      pages: journal.entries.filter((entry) => entry.baseHash !== null).map((entry) => ({
        docPath: entry.docPath,
        baseHash: entry.baseHash!,
        liveHash: null,
      })),
    };
  }
  const written = await writeChangeSetRecord(docsRoot, kept);
  if (!written.ok) return { id, outcome: "skipped", detail: written.detail };
  // The journal goes only once every page is back: a recovery that could not finish runs again at the next start.
  if (problems.length === 0) await deleteChangeSetJournal(docsRoot, id);
  return problems.length > 0 ? { id, outcome: "conflict", detail: problems.join(" ") } : { id, outcome: "restored" };
}

// TODO(port:A-FN): recoverChangeSetJournals: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
/** Recovers every journal under `.changesets/`. Logs one line per journal. */
export async function recoverChangeSetJournals(docsRoot: string): Promise<ChangeSetRecovery[]> {
  let names: string[];
  try {
    names = (await docsFs(docsRoot).readdirEntries(changeSetsDirectoryAbs(docsRoot)))
      .filter((entry) => entry.isFile() && isChangeSetJournalFileName(entry.name))
      .map((entry) => entry.name);
  } catch {
    return [];
  }
  const results: ChangeSetRecovery[] = [];
  for (const name of names.sort()) {
    const id = name.slice(0, -".journal.json".length);
    const result = await recoverChangeSetJournal(docsRoot, id);
    console.error(`[docs-changesets] recovered the apply journal of ${id}: ${result.outcome}${result.detail ? ` (${result.detail})` : ""}`);
    results.push(result);
  }
  return results;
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

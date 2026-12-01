import { join } from "node:path";

import { resolveDocBundleJsonPath } from "@codecaine-ai/docs-index/paths";
import { canonicalPathKey, docsFs } from "@codecaine-ai/docs-index/safe-path";

import { validateDocDocument } from "@codecaine-ai/docs-model/doc-schema";

import { indexDocSourceBestEffort } from "../backlinks-cache";
import { restoreAnnotationSidecar } from "./annotation-migrations";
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
 *   wrote), a create or delete that began, and a move that cannot go back
 *   cleanly. Annotation moves that began and are not marked done go back to
 *   the sidecar bytes the journal took before they ran.
 * - The journal goes only when nothing is left to put back; a recovery that
 *   stops part way runs again at the next start and ends the same way. A move
 *   back is marked before its rename, so one stopped inside is a conflict.
 * - A declined change-set is never reopened: its journal just goes. A journal
 *   whose owner process still runs (a live apply elsewhere) is skipped.
 */

export type ChangeSetJournalEntry = {
  docPath: string;
  proposalId: string;
  /** The page hash the proposal was staged on (docs_read form). */
  baseHash: string | null;
  /** SHA-256 of the raw doc.json bytes before the apply; null for a page that did not exist. */
  beforeHash: string | null;
  done: boolean;
  /** Accepted before this apply began: recovery leaves its page and proposal alone. */
  preAccepted?: boolean;
};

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
  /** The process that writes this journal: a recovery in another process skips it while that process lives. */
  owner?: { pid: number; startedAt: string };
  /** The annotation moves began (written before applyAnnotationMigrations runs). */
  migrationsStarted?: boolean;
  /** The bytes of each annotation sidecar before the moves (null: no file), written with migrationsStarted. */
  migrationSidecars?: Array<{ path: string; before: string | null }>;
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

export async function writeChangeSetJournal(docsRoot: string, journal: ChangeSetJournal): Promise<void> {
  const abs = changeSetJournalAbs(docsRoot, journal.id);
  if (!abs) throw new Error(`Invalid change-set id: ${journal.id}`);
  await docsFs(docsRoot).atomicWrite(abs, `${JSON.stringify(journal, null, 2)}\n`);
}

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

export type ChangeSetRecovery = {
  id: string;
  outcome: "applied" | "restored" | "conflict" | "skipped";
  detail?: string;
};

/**
 * Puts one page back to its exact bytes before the apply (the history blob of `beforeHash`), when its live bytes are
 * this change-set's. A page already at those bytes is left alone, so a rerun is a no-op. Undefined on success, else
 * why it could not.
 */
export async function restorePage(docsRoot: string, id: string, entry: ChangeSetJournalEntry): Promise<string | undefined> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, entry.docPath);
  if (!jsonAbs) return `Invalid docs path: ${entry.docPath}`;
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

/** True while a process with this pid runs (signal 0 checks, sends nothing). */
function processAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Sets one accepted proposal back to staged, so the next accept applies it again. */
async function reopenProposalFile(docsRoot: string, docPath: string, proposalId: string): Promise<string | undefined> {
  const jsonAbs = resolveDocBundleJsonPath(docsRoot, docPath);
  if (!jsonAbs) return `Invalid docs path: ${docPath}`;
  const sidecarAbs = join(jsonAbs, "..", "proposals.json");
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
  if (journal.owner && journal.owner.pid !== process.pid && processAlive(journal.owner.pid)) {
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
  if (allDone) {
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
      const begunBefore = (journal.moveBackStarted ?? []).includes(index);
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
    if (journal.migrationSidecars) {
      // The journal holds each sidecar's bytes before the moves: put them back exactly.
      for (const sidecar of [...journal.migrationSidecars].reverse()) {
        try {
          await restoreAnnotationSidecar(docsRoot, sidecar.path, sidecar.before);
        } catch (error) {
          problems.push(`${sidecar.path} could not go back to its bytes before the annotation moves: ${error instanceof Error ? error.message : String(error)}`);
        }
      }
    } else {
      problems.push("The annotation moves began before the stop; their sidecars are not in the journal, so a person must check the annotations.");
    }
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

/**
 * Writes approved changes to a corpus, and undoes such a write. These are the only writes this
 * package makes to docs. Each write is guarded:
 * - The page must hash to what the sweep read.
 * - The page must have no uncommitted edit that the rollout did not make.
 * - Its doc.json is copied to the backup folder first.
 * - The ops go through docs-server's typed write path with the page's hash as the precondition.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, copyFile, constants, mkdir, readdir, readFile, realpath, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { validateDocDocument } from "@codecaine-ai/docs-model";
import type { SweepResult } from "../types";
import { Data, Effect, Result, Schema } from "effect";
import { docHash, planStageEffect, type StagePlan } from "./stage";

/** The session the rollout's writes carry, so docs-server's draft locks can tell them apart. */
const SESSION = "ste-rollout";

export interface ApplyOptions {
  result: SweepResult;
  /** The change keys to apply, from decide. */
  approved: ReadonlySet<string>;
  docsRoot: string;
  /** Each page's doc.json is copied here before it is written. apply-report.json goes here too. */
  backupDir: string;
  /**
   * The pages the rollout wrote. Such a page may have uncommitted changes. A line is an absolute
   * doc.json path (apply writes these), or a page path relative to the docs folder of the project
   * that holds the rollout folder, `<project>/.tmp/ste-rollout/touched.txt`.
   */
  touchedFile: string;
  dryRun?: boolean;
  log?(line: string): void;
}

export const AppliedPage = Schema.Struct({
  page: Schema.mutableKey(Schema.String),
  /** The absolute doc.json path. */
  doc: Schema.mutableKey(Schema.String),
  keys: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))),
  ops: Schema.mutableKey(Schema.Number),
  backup: Schema.mutableKey(Schema.String),
  /** SHA-256 of the doc.json bytes before and right after the write. Restore needs afterHash. */
  beforeHash: Schema.mutableKey(Schema.String),
  afterHash: Schema.mutableKey(Schema.String)
})
export type AppliedPage = typeof AppliedPage.Type

export const ApplyReport = Schema.Struct({
  docsRoot: Schema.mutableKey(Schema.String),
  backupDir: Schema.mutableKey(Schema.String),
  corpus: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  sweepStartedAt: Schema.mutableKey(Schema.String),
  startedAt: Schema.mutableKey(Schema.String),
  finishedAt: Schema.mutableKey(Schema.String),
  dryRun: Schema.mutableKey(Schema.Boolean),
  applied: Schema.mutableKey(Schema.mutable(Schema.Array(AppliedPage))),
  /** A dry run's pages: what a real run would write. */
  wouldApply: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.Struct({ page: Schema.mutableKey(Schema.String), keys: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))), ops: Schema.mutableKey(Schema.Number) })))),
  skipped: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.Struct({ page: Schema.mutableKey(Schema.String), reason: Schema.mutableKey(Schema.String), keys: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.String))) })))),
  /** Approved changes that their page's write leaves out. */
  held: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.Struct({ key: Schema.mutableKey(Schema.String), reason: Schema.mutableKey(Schema.String) }))))
})
export type ApplyReport = typeof ApplyReport.Type

export const APPLY_REPORT = "apply-report.json";

/** An apply or a restore that cannot go on: a reused backup folder, a failed git status, or a file call that failed. */
export class ApplyError extends Data.TaggedError("ApplyError")<{ readonly message: string; readonly cause?: unknown }> {}

/** A file system call or a module load. A failure keeps the system's own message. */
const fsCall = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new ApplyError({ message: cause instanceof Error ? cause.message : String(cause), cause }) });

/**
 * Applies the approved changes page by page. apply-report.json in the backup folder is rewritten
 * after every page, so a run that stops halfway still records every page it wrote. A dry run
 * writes nothing at all: it only returns the report.
 */
export const applyApprovedEffect = Effect.fn("applyApproved")(function* (options: ApplyOptions) {
  const log = options.log ?? (() => {});
  const docsRoot = yield* fsCall(() => realpath(options.docsRoot));
  const backupDir = path.resolve(options.backupDir);
  if (!options.dryRun) {
    // One folder per run: a reused folder would mix two runs' backups and lose one run's report.
    const existing = yield* fsCall(() => readdir(backupDir)).pipe(Effect.orElseSucceed((): string[] => []));
    if (existing.length) return yield* new ApplyError({ message: `The backup folder is not empty: ${backupDir}` });
    yield* fsCall(() => mkdir(backupDir, { recursive: true }));
  }
  const report: ApplyReport = {
    docsRoot,
    backupDir,
    ...(options.result.config.corpus ? { corpus: options.result.config.corpus } : {}),
    sweepStartedAt: options.result.startedAt,
    startedAt: new Date().toISOString(),
    finishedAt: "",
    dryRun: !!options.dryRun,
    applied: [],
    wouldApply: [],
    skipped: [],
    held: [],
  };
  const saveReport = options.dryRun
    ? Effect.void
    : Effect.suspend(() => fsCall(() => writeFile(path.join(backupDir, APPLY_REPORT), `${JSON.stringify(report, null, 2)}\n`)));
  const dirty = yield* gitDirtyFilesEffect(docsRoot);
  const touched = yield* readTouched(options.touchedFile);
  const skip = (page: string, reason: string, keys: string[]) => {
    report.skipped.push({ page, reason, keys });
    log(`skipped ${page || "."}: ${reason}`);
  };

  for (const page of options.result.pages) {
    const keys = [...options.approved].filter((key) => key.startsWith(`${page.path}#`)).sort();
    if (!keys.length) continue;
    const doc = path.join(docsRoot, page.path, "doc.json");
    const read = yield* Effect.result(fsCall(() => readFile(doc, "utf8")));
    if (Result.isFailure(read)) {
      skip(page.path, `cannot read doc.json: ${messageOf(read.failure)}`, keys);
      continue;
    }
    const raw = read.success;
    const loaded = parseDoc(raw);
    if (!loaded) {
      skip(page.path, "doc.json is not a valid page", keys);
      continue;
    }
    if (!page.baseHash || docHash(loaded) !== page.baseHash) {
      skip(page.path, "changed since sweep", keys);
      continue;
    }
    if (dirty?.has(doc) && !touched.has(doc)) {
      skip(page.path, "uncommitted changes that the rollout did not make", keys);
      continue;
    }
    const planned = yield* Effect.result(planStageEffect(loaded, page, options.approved));
    if (Result.isFailure(planned)) {
      skip(page.path, messageOf(planned.failure), keys);
      continue;
    }
    const plan: StagePlan = planned.success;
    report.held.push(...plan.held);
    if (!plan.ops.length) {
      skip(page.path, "no approved change can be staged", keys);
      continue;
    }
    if (options.dryRun) {
      report.wouldApply.push({ page: page.path, keys: plan.staged, ops: plan.ops.length });
      log(`would apply ${page.path || "."}: ${count(plan.staged.length, "change")}, ${count(plan.ops.length, "op")}`);
      continue;
    }

    const backup = path.join(backupDir, page.path, "doc.json");
    yield* fsCall(() => mkdir(path.dirname(backup), { recursive: true }));
    // Never overwrite a backup: an older backup is the only copy of an older state.
    yield* fsCall(() => copyFile(doc, backup, constants.COPYFILE_EXCL));
    const beforeHash = sha256(raw);
    const baseHash = page.baseHash;
    const write = yield* Effect.result(
      Effect.tryPromise(async () => {
        const { applyDocOpsToBundle } = await import("@codecaine-ai/docs-server");
        // normalize: false keeps the write to the approved changes alone (no title-heading cleanup).
        return applyDocOpsToBundle(docsRoot, page.path || "doc.json", plan.ops, baseHash, SESSION, { lintPhase: "draft", normalize: false });
      }),
    );
    const refusal = Result.isFailure(write)
      ? `the write failed: ${messageOf(write.failure.cause)}`
      : write.success.ok
        ? undefined
        : `the write was refused (${write.success.status}): ${write.success.detail}`;
    // Trust the file, not the result: a write that failed late may still have changed it.
    const afterHash = sha256(yield* fsCall(() => readFile(doc, "utf8")));
    if (afterHash === beforeHash) {
      yield* fsCall(() => unlink(backup));
      skip(page.path, refusal ?? "the write changed nothing", keys);
      continue;
    }
    if (!touched.has(doc)) {
      yield* fsCall(() => mkdir(path.dirname(options.touchedFile), { recursive: true }));
      yield* fsCall(() => appendFile(options.touchedFile, `${doc}\n`));
      touched.add(doc);
    }
    report.applied.push({ page: page.path, doc, keys: plan.staged, ops: plan.ops.length, backup, beforeHash, afterHash });
    yield* saveReport;
    log(`applied ${page.path || "."}: ${count(plan.staged.length, "change")}, ${count(plan.ops.length, "op")}${refusal ? ` (${refusal})` : ""}`);
  }

  report.finishedAt = new Date().toISOString();
  yield* saveReport;
  return report;
});

/** applyApprovedEffect as a Promise. Rejects with ApplyError. */
export async function applyApproved(options: ApplyOptions): Promise<ApplyReport> {
  return Effect.runPromise(applyApprovedEffect(options));
}

export const RestoreReport = Schema.Struct({
  backupDir: Schema.mutableKey(Schema.String),
  startedAt: Schema.mutableKey(Schema.String),
  finishedAt: Schema.mutableKey(Schema.String),
  restored: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.Struct({ page: Schema.mutableKey(Schema.String), doc: Schema.mutableKey(Schema.String) })))),
  conflicts: Schema.mutableKey(Schema.mutable(Schema.Array(Schema.Struct({ page: Schema.mutableKey(Schema.String), doc: Schema.mutableKey(Schema.String), reason: Schema.mutableKey(Schema.String) }))))
})
export type RestoreReport = typeof RestoreReport.Type

/**
 * Puts back every page an apply wrote, from its backup. A page is restored only when its doc.json
 * still holds exactly the bytes the apply wrote. Anything else is a conflict, left as it is.
 */
export const restoreBackupsEffect = Effect.fn("restoreBackups")(function* (backupDir: string, log: (line: string) => void = () => {}) {
  const dir = path.resolve(backupDir);
  const appliedText = yield* fsCall(() => readFile(path.join(dir, APPLY_REPORT), "utf8"));
  const applied = yield* Effect.try({
    try: () => JSON.parse(appliedText) as ApplyReport,
    catch: (cause) => new ApplyError({ message: messageOf(cause), cause }),
  });
  const report: RestoreReport = { backupDir: dir, startedAt: new Date().toISOString(), finishedAt: "", restored: [], conflicts: [] };
  const conflict = (page: string, doc: string, reason: string) => {
    report.conflicts.push({ page, doc, reason });
    log(`conflict ${page || "."}: ${reason}`);
  };
  const { atomicWriteFile } = yield* fsCall(() => import("@codecaine-ai/docs-server"));
  const { recordDocFileVersion } = yield* fsCall(() => import("@codecaine-ai/docs-server/doc-history"));
  for (const entry of applied.applied ?? []) {
    const read = yield* Effect.result(fsCall(() => readFile(entry.doc, "utf8")));
    if (Result.isFailure(read)) {
      conflict(entry.page, entry.doc, `cannot read doc.json: ${messageOf(read.failure)}`);
      continue;
    }
    const current = read.success;
    if (sha256(current) !== entry.afterHash) {
      conflict(entry.page, entry.doc, "changed since apply");
      continue;
    }
    const backup = yield* fsCall(() => readFile(entry.backup, "utf8"));
    if (sha256(backup) !== entry.beforeHash) {
      conflict(entry.page, entry.doc, "the backup does not match the hash the apply recorded");
      continue;
    }
    // The put-back is a save: its version goes to the page history first (writer `restore`).
    const recorded = yield* Effect.result(fsCall(() => recordDocFileVersion(applied.docsRoot, entry.doc, backup, { writer: "restore", previous: current })));
    if (Result.isFailure(recorded)) {
      conflict(entry.page, entry.doc, `the page history could not record the restore: ${messageOf(recorded.failure)}`);
      continue;
    }
    yield* fsCall(() => atomicWriteFile(entry.doc, backup));
    report.restored.push({ page: entry.page, doc: entry.doc });
    log(`restored ${entry.page || "."}`);
  }
  report.finishedAt = new Date().toISOString();
  yield* fsCall(() => writeFile(path.join(dir, "restore-report.json"), `${JSON.stringify(report, null, 2)}\n`));
  return report;
});

/** restoreBackupsEffect as a Promise. Rejects with ApplyError. */
export async function restoreBackups(backupDir: string, log: (line: string) => void = () => {}): Promise<RestoreReport> {
  return Effect.runPromise(restoreBackupsEffect(backupDir, log));
}

/**
 * The absolute paths of files git reports as modified, staged, or untracked under `docsRoot`.
 * Undefined when `docsRoot` is not in a git repository, so there is nothing to check.
 */
export const gitDirtyFilesEffect = (docsRoot: string): Effect.Effect<Set<string> | undefined, ApplyError> => Effect.suspend(() => {
  const top = spawnSync("git", ["-C", docsRoot, "rev-parse", "--show-toplevel"], { encoding: "utf8" });
  if (top.status !== 0) return Effect.succeed(undefined);
  const repo = top.stdout.trim();
  const scope = path.relative(repo, docsRoot) || ".";
  const status = spawnSync("git", ["-C", repo, "status", "--porcelain=v1", "-z", "--untracked-files=all", "--", scope], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  // A failed status must stop the apply: without it, a dirty page would look clean.
  if (status.status !== 0) return Effect.fail(new ApplyError({ message: `git status failed in ${repo}: ${status.stderr.trim()}` }));
  const dirty = new Set<string>();
  const entries = status.stdout.split("\0");
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    if (entry.length < 4) continue;
    dirty.add(path.join(repo, entry.slice(3)));
    // A rename or copy is followed by its source path, which is not a status entry.
    if (entry[0] === "R" || entry[0] === "C") i += 1;
  }
  return Effect.succeed(dirty);
});

/** gitDirtyFilesEffect, run now. Throws ApplyError when git status fails. */
export function gitDirtyFiles(docsRoot: string): Set<string> | undefined {
  return Effect.runSync(gitDirtyFilesEffect(docsRoot));
}

/** The absolute doc.json paths that touched.txt lists. See ApplyOptions.touchedFile for its lines. */
const readTouched = Effect.fn("readTouched")(function* (file: string) {
  const text = yield* fsCall(() => readFile(file, "utf8")).pipe(Effect.orElseSucceed(() => undefined));
  if (text === undefined) return new Set<string>();
  const projectDocs = path.resolve(path.dirname(file), "..", "..", "docs");
  const docsRoot = yield* fsCall(() => realpath(projectDocs)).pipe(Effect.orElseSucceed(() => projectDocs));
  return new Set(
    text
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        if (!path.isAbsolute(line)) return path.join(docsRoot, line, "doc.json");
        return line.endsWith(".json") ? line : path.join(line, "doc.json");
      }),
  );
});

function parseDoc(raw: string) {
  try {
    const validated = validateDocDocument(JSON.parse(raw));
    return validated.ok ? validated.document : undefined;
  } catch {
    return undefined;
  }
}

function count(n: number, noun: string): string {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function messageOf(error: unknown): string {
  return (error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").trim();
}

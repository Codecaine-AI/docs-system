import { afterEach, expect, test } from "bun:test";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";

import { getBacklinksDb } from "../../backlinks-cache";
import { listDocVersions } from "../../doc-history";
import { getBundleProposals, stageBundleProposal } from "../../proposal-ops";
import { createDocsRoutes } from "../../routes";
import { createDocsStore } from "../../store";
import { pageHash } from "../../__tests__/fixtures/page-hash";
import { indexDocSourceBestEffort } from "../../backlinks-cache";
import { acceptChangeSet, rejectChangeSet } from "../changeset-ops";
import { processStartStamp, recoverChangeSetJournals } from "../changeset-journal";
import { readChangeSetRecord, type PositionedDocChangeSetTreeOp } from "../changesets-sidecar";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function doc(id: string, text: string): DocDocument {
  return {
    schemaVersion: 1, id, title: id, root: "root", blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["p"] },
      p: { id: "p", type: "paragraph", props: {}, children: [], text: [{ insert: text }] },
    },
  };
}
const edit = (text: string) => ({ type: "updateBlock" as const, blockId: "p", text: [{ insert: text }] });
const page = (root: string, path: string) => readFile(join(root, path, "doc.json"));
const exists = (path: string) => access(path).then(() => true, () => false);

/** Two pages, a proposal staged on each, and one change-set staged on a Session branch. */
async function setup(options: { handWritten?: boolean; alphaLinksTo?: string } = {}) {
  const root = await mkdtemp(join(tmpdir(), "changeset-journal-")); roots.push(root);
  for (const path of ["alpha", "beta"]) {
    await mkdir(join(root, path));
    // handWritten: the bytes a person or another writer saved (key order `children` before `text`), not the
    // canonical serialization. A rollback must still put back these exact bytes.
    const page = doc(path, `The ${path} page opens here.`);
    await writeFile(join(root, path, "doc.json"), options.handWritten ? `${JSON.stringify(page, null, 2)}\n` : serializeDocDocument(page));
  }
  await getBacklinksDb(root);
  const proposals: string[] = [];
  for (const path of ["alpha", "beta"]) {
    const text = `The ${path} page changes on the branch.`;
    const ops = path === "alpha" && options.alphaLinksTo
      ? [{ type: "updateBlock" as const, blockId: "p", text: [{ insert: text, attributes: { reference: { kind: "doc", path: options.alphaLinksTo } } }] }]
      : [edit(text)];
    const staged = await stageBundleProposal(root, path, { ops, summary: `Edit ${path}` });
    if (!staged.ok) throw new Error(staged.detail);
    proposals.push(staged.proposal.id);
  }
  const store = createDocsStore(root);
  const created = await store.changesetStage({
    summary: "Branch docs",
    sessionId: "ses-demo",
    branch: "ks/demo",
    entries: [{ docPath: "alpha", proposalId: proposals[0]! }, { docPath: "beta", proposalId: proposals[1]! }],
  });
  if (!created.ok) throw new Error(created.detail);
  const before = { alpha: await page(root, "alpha"), beta: await page(root, "beta") };
  return { root, store, app: createDocsRoutes(store), id: created.changeset.id, before };
}

const post = (app: ReturnType<typeof createDocsRoutes>, path: string, body: unknown) =>
  app.handle(new Request(`http://docs${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

test("a merged change-set applies each entry once and records a version per page; a repeated accept changes nothing", async () => {
  const { root, app, id } = await setup();
  expect((await post(app, `/api/changesets/${id}/bind`, { pr_url: "https://github.com/o/r/pull/215" })).status).toBe(200);

  expect((await post(app, `/api/changesets/${id}/accept`, { resolved_by: "pr-merged" })).status).toBe(200);
  const applied = await readChangeSetRecord(root, id);
  expect(applied.ok && applied.changeset).toMatchObject({ status: "applied", resolvedBy: "pr-merged", prUrl: "https://github.com/o/r/pull/215", branch: "ks/demo", sessionId: "ses-demo" });
  for (const path of ["alpha", "beta"]) {
    expect((await listDocVersions(root, path)).at(-1)?.writer).toBe(`changeset ${id}`);
    expect((await page(root, path)).toString()).toContain("changes on the branch");
  }
  expect(await exists(join(root, ".changesets", `${id}.journal.json`))).toBe(false);

  const after = { alpha: await page(root, "alpha"), beta: await page(root, "beta") };
  const again = await post(app, `/api/changesets/${id}/accept`, { resolved_by: "pr-merged" });
  expect(again.status).toBe(409);
  expect({ alpha: await page(root, "alpha"), beta: await page(root, "beta") }).toEqual(after);
  expect(await listDocVersions(root, "alpha")).toHaveLength(2);
});

test("a stale base answers 409, keeps the change-set open with the conflict, and overwrites no page", async () => {
  const { root, store, app, id } = await setup();
  // A newer edit to beta lands on the live page after the branch staged its proposal.
  expect((await store.applyDocOps("beta", [edit("Someone else edited beta.")], await pageHash(root, "beta"))).ok).toBe(true);
  const live = { alpha: await page(root, "alpha"), beta: await page(root, "beta") };

  const refused = await post(app, `/api/changesets/${id}/accept`, { resolved_by: "pr-merged" });
  expect(refused.status).toBe(409);
  const body = await refused.json() as { conflict: { pages: Array<{ doc_path: string }> } };
  expect(body.conflict.pages.map((p) => p.doc_path)).toEqual(["beta"]);
  expect({ alpha: await page(root, "alpha"), beta: await page(root, "beta") }).toEqual(live);
  const record = await readChangeSetRecord(root, id);
  expect(record.ok && record.changeset.status).toBe("open");
  expect(record.ok && record.changeset.conflict?.pages.map((p) => p.docPath)).toEqual(["beta"]);
});

test("a restart after the first page write puts that page back and keeps the change-set open for the next accept", async () => {
  const { root, id, before } = await setup();
  const child = Bun.spawn(["bun", join(import.meta.dir, "../../__tests__/fixtures/crash-at-doc-write.ts"), root, "accept", id, "2"], { stdout: "pipe", stderr: "pipe" });
  await child.exited;
  expect(child.signalCode).toBe("SIGKILL");
  // The stop left alpha applied, beta untouched, and the journal on disk.
  expect((await page(root, "alpha")).equals(before.alpha)).toBe(false);
  expect(await page(root, "beta")).toEqual(before.beta);
  expect(await exists(join(root, ".changesets", `${id}.journal.json`))).toBe(true);

  // The docs server starts again.
  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["restored"]);
  expect(await page(root, "alpha")).toEqual(before.alpha);
  expect(await exists(join(root, ".changesets", `${id}.journal.json`))).toBe(false);
  const record = await readChangeSetRecord(root, id);
  expect(record.ok && record.changeset.status).toBe("open");
  const proposals = await getBundleProposals(root, "alpha");
  expect(proposals.ok && proposals.proposals[0]!.status).toBe("staged");

  const accepted = await acceptChangeSet(root, id, { resolvedBy: "pr-merged" });
  expect(accepted.ok).toBe(true);
  for (const path of ["alpha", "beta"]) expect((await page(root, path)).toString()).toContain("changes on the branch");
});

test("a journal whose every entry is done recovers as applied", async () => {
  const { root, id } = await setup();
  const accepted = await acceptChangeSet(root, id, { resolvedBy: "pr-merged" });
  expect(accepted.ok).toBe(true);
  // The stop came after the last page write and before the record said applied.
  const record = await readChangeSetRecord(root, id);
  if (!record.ok) throw new Error(record.detail);
  await writeFile(join(root, ".changesets", `${id}.json`), `${JSON.stringify({ ...record.changeset, status: "open", resolvedAt: undefined, resolvedBy: undefined }, null, 2)}\n`);
  await writeFile(join(root, ".changesets", `${id}.journal.json`), JSON.stringify({
    id, startedAt: "2026-12-02T14:05:11Z", resolvedBy: "pr-merged", treeOpsDone: [],
    entries: record.changeset.entries.map((entry) => ({ ...entry, baseHash: null, beforeHash: null, done: true })),
  }));
  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["applied"]);
  const recovered = await readChangeSetRecord(root, id);
  expect(recovered.ok && recovered.changeset).toMatchObject({ status: "applied", resolvedBy: "pr-merged" });
});

test.each([["pr-closed"], ["session-done"], ["person"]] as const)("a reject records resolvedBy %s and drops the change-set", async (resolvedBy) => {
  const { root, app, id, before } = await setup();
  expect((await post(app, `/api/changesets/${id}/reject`, { resolved_by: resolvedBy })).status).toBe(200);
  const record = await readChangeSetRecord(root, id);
  expect(record.ok && record.changeset).toMatchObject({ status: "declined", resolvedBy });
  expect(await page(root, "alpha")).toEqual(before.alpha);
  expect((await post(app, `/api/changesets/${id}/bind`, { pr_url: "https://github.com/o/r/pull/1" })).status).toBe(409);
});

test("a restart during recovery finishes it: the page goes back to its exact bytes, then the journal goes", async () => {
  const { root, id, before } = await setup({ handWritten: true });
  const crash = (mode: string, n: string) =>
    Bun.spawn(["bun", join(import.meta.dir, "../../__tests__/fixtures/crash-at-doc-write.ts"), root, mode, id, n], { stdout: "pipe", stderr: "pipe" });
  const apply = crash("accept", "2");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  expect((await page(root, "alpha")).equals(before.alpha)).toBe(false);

  // The first recovery stops after it recorded alpha's bytes before the apply, right before it writes the page.
  const recovery = crash("recover", "1");
  await recovery.exited;
  expect(recovery.signalCode).toBe("SIGKILL");
  expect((await page(root, "alpha")).equals(before.alpha)).toBe(false);
  expect(await exists(join(root, ".changesets", `${id}.journal.json`))).toBe(true);

  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["restored"]);
  expect(await page(root, "alpha")).toEqual(before.alpha);
  expect(await page(root, "beta")).toEqual(before.beta);
  expect(await exists(join(root, ".changesets", `${id}.journal.json`))).toBe(false);
  const proposals = await getBundleProposals(root, "alpha");
  expect(proposals.ok && proposals.proposals[0]!.status).toBe("staged");
  const record = await readChangeSetRecord(root, id);
  expect(record.ok && record.changeset.status).toBe("open");
});

test("an entry that cannot apply (a rejected proposal) refuses the accept before any write, with the conflict on the record", async () => {
  const { root, store, id, before } = await setup({ handWritten: true });
  const record = await readChangeSetRecord(root, id);
  if (!record.ok) throw new Error(record.detail);
  expect((await store.rejectProposal("beta", record.changeset.entries[1]!.proposalId)).ok).toBe(true);

  const refused = await acceptChangeSet(root, id, { resolvedBy: "pr-merged" });
  expect(refused).toMatchObject({ ok: false, status: 409, detail: "Proposal is already rejected." });
  expect(await page(root, "alpha")).toEqual(before.alpha);
  const after = await readChangeSetRecord(root, id);
  expect(after.ok && after.changeset).toMatchObject({ status: "open", conflict: { detail: "beta: Proposal is already rejected.", pages: [{ docPath: "beta" }] } });
});

test("a rollback after a later entry fails puts every applied page back to its exact bytes", async () => {
  const { root, store, id, before } = await setup({ handWritten: true });
  // Another session holds a draft lock on beta: its write refuses after alpha's applied.
  expect(store.locks.acquire({ kind: "doc", path: "beta" }, "another-session").ok).toBe(true);

  const refused = await acceptChangeSet(root, id, { resolvedBy: "pr-merged" });
  expect(refused).toMatchObject({ ok: false, status: 423, rolledBack: true });
  expect(await page(root, "alpha")).toEqual(before.alpha);
  expect(await exists(join(root, ".changesets", `${id}.journal.json`))).toBe(false);
  const proposals = await getBundleProposals(root, "alpha");
  expect(proposals.ok && proposals.proposals[0]!.status).toBe("staged");
});

test("a decline clears a conflict the change-set held", async () => {
  const { root, store, app, id } = await setup();
  expect((await store.applyDocOps("beta", [edit("Someone else edited beta.")], await pageHash(root, "beta"))).ok).toBe(true);
  expect((await post(app, `/api/changesets/${id}/accept`, { resolved_by: "pr-merged" })).status).toBe(409);
  expect((await post(app, `/api/changesets/${id}/reject`, { resolved_by: "pr-closed" })).status).toBe(200);
  const record = await readChangeSetRecord(root, id);
  expect(record.ok && record.changeset.status).toBe("declined");
  expect(record.ok && record.changeset.conflict).toBeUndefined();
});

const crashChild = (root: string, mode: string, id: string, n: string, flags: string[] = []) =>
  Bun.spawn(["bun", join(import.meta.dir, "../../__tests__/fixtures/crash-at-doc-write.ts"), root, mode, id, n, ...flags], { stdout: "pipe", stderr: "pipe" });

test("a journal write that fails after a page changed rolls the whole accept back", async () => {
  const { root, id, before } = await setup({ handWritten: true });
  // Journal write 1 starts the apply; write 2 marks alpha done, after alpha's page write. It fails.
  const child = crashChild(root, "fail-journal", id, "2");
  const out = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  const answer = JSON.parse(out.trim().split("\n").at(-1)!);
  expect(answer).toMatchObject({ ok: false, status: 500, rolledBack: true });
  expect(await page(root, "alpha")).toEqual(before.alpha);
  expect(await page(root, "beta")).toEqual(before.beta);
  const record = await readChangeSetRecord(root, id);
  expect(record.ok && record.changeset.status).toBe("open");
});

test("a stop after every page write but before the annotation moves is not an applied change-set", async () => {
  const { root, id } = await setup();
  const record = await readChangeSetRecord(root, id);
  if (!record.ok) throw new Error(record.detail);
  await writeFile(join(root, ".changesets", `${id}.json`), `${JSON.stringify({ ...record.changeset, annotationMigrations: [{ fromDocPath: "alpha", toDocPath: "beta", blockIds: ["p"] }] }, null, 2)}\n`);
  await writeFile(join(root, ".changesets", `${id}.journal.json`), JSON.stringify({
    id, startedAt: "2026-12-02T14:05:11Z", resolvedBy: "pr-merged", treeOpsDone: [], migrationsDone: false,
    entries: record.changeset.entries.map((entry) => ({ ...entry, baseHash: null, beforeHash: null, done: true })),
  }));
  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).not.toContain("applied");
  const after = await readChangeSetRecord(root, id);
  expect(after.ok && after.changeset.status).toBe("open");
});

test("recovery keeps a page someone edited after the interrupted apply, and records the conflict", async () => {
  const { root, id } = await setup();
  const apply = crashChild(root, "accept", id, "2");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  const edited = `${JSON.stringify(doc("alpha", "Ford edited alpha by hand."), null, 2)}\n`;
  await writeFile(join(root, "alpha", "doc.json"), edited);
  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["conflict"]);
  expect((await page(root, "alpha")).toString()).toBe(edited);
  const record = await readChangeSetRecord(root, id);
  expect(record.ok && record.changeset.conflict?.detail).toContain("alpha changed after the interrupted apply");
});

test("a store write waits for journal recovery at start, so it never lands between a restore and its proposal reopen", async () => {
  const { root, id, before } = await setup();
  const apply = crashChild(root, "accept", id, "2");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  const record = await readChangeSetRecord(root, id);
  if (!record.ok) throw new Error(record.detail);
  // A new process: a fresh store, and at once a write on the page the stopped apply changed.
  const child = crashChild(root, "store-accept", "alpha", record.changeset.entries[0]!.proposalId);
  const out = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  expect(JSON.parse(out.trim().split("\n").at(-1)!).ok).toBe(true);
  expect((await page(root, "alpha")).equals(before.alpha)).toBe(false);
  const proposals = await getBundleProposals(root, "alpha");
  expect(proposals.ok && proposals.proposals[0]!.status).toBe("accepted");
});

test("recovery reindexes the backlinks of each page it puts back", async () => {
  const { root, id } = await setup({ alphaLinksTo: "beta" });
  const apply = crashChild(root, "accept", id, "2");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  const store = createDocsStore(root);
  await recoverChangeSetJournals(root);
  expect((await store.backlinks("beta")).map((row) => row.sourcePath)).not.toContain("alpha/doc.json");
});

test("a restart after a page move of the apply moves the page back, and the next accept applies the whole change-set", async () => {
  const { root, store, id, before } = await setup();
  await mkdir(join(root, "legacy"));
  const legacy = serializeDocDocument(doc("legacy", "The legacy page opens here."));
  await writeFile(join(root, "legacy", "doc.json"), legacy);
  const record = await readChangeSetRecord(root, id);
  if (!record.ok) throw new Error(record.detail);
  const staged = await store.changesetStage({ summary: "With a move", sessionId: "ses-demo", entries: record.changeset.entries, treeOps: [{ kind: "move-doc", from: "legacy", to: "moved", position: 1 }] });
  if (!staged.ok) throw new Error(staged.detail);
  const apply = crashChild(root, "accept-after-rename", staged.changeset.id, "/moved");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  expect(await exists(join(root, "moved", "doc.json"))).toBe(true);

  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toContain("restored");
  expect((await readFile(join(root, "legacy", "doc.json"))).toString()).toBe(legacy);
  expect(await exists(join(root, "moved"))).toBe(false);
  expect(await page(root, "alpha")).toEqual(before.alpha);

  const accepted = await acceptChangeSet(root, staged.changeset.id, { resolvedBy: "pr-merged" });
  expect(accepted.ok).toBe(true);
  expect(await exists(join(root, "moved", "doc.json"))).toBe(true);
});

test.each([
  ["http://github.com/o/r/pull/1"], ["javascript:alert(1)"], ["https:no-host"],
  ["https://github.com@evil.example/o/r/pull/1"], ["https://evil.example/o/r/pull/1"], ["https://github.com/o/r/issues/1"],
])("bind refuses a pr_url that is not a GitHub pull request URL: %s", async (prUrl) => {
  const { root, app, id } = await setup();
  expect((await post(app, `/api/changesets/${id}/bind`, { pr_url: prUrl })).status).toBe(400);
  const record = await readChangeSetRecord(root, id);
  expect(record.ok && record.changeset.prUrl).toBeUndefined();
});

/** A change-set with alpha, beta and a move legacy -> moved, its accept stopped right after the move. */
async function stoppedAfterMove() {
  const world = await setup();
  const { root, store, id } = world;
  await mkdir(join(root, "legacy"));
  await writeFile(join(root, "legacy", "doc.json"), serializeDocDocument(doc("legacy", "The legacy page opens here.")));
  const record = await readChangeSetRecord(root, id);
  if (!record.ok) throw new Error(record.detail);
  const staged = await store.changesetStage({ summary: "With a move", sessionId: "ses-demo", entries: record.changeset.entries, treeOps: [{ kind: "move-doc", from: "legacy", to: "moved", position: 1 }] });
  if (!staged.ok) throw new Error(staged.detail);
  const apply = crashChild(root, "accept-after-rename", staged.changeset.id, "/moved");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  return { ...world, moveId: staged.changeset.id };
}

test("a page move back whose link rewrite fails is a recorded conflict, not a clean restore", async () => {
  const { root, moveId } = await stoppedAfterMove();
  // A page that links to the moved page, indexed, then broken on disk: the move back cannot rewrite it.
  const referrer = doc("ref", "See the moved page.");
  referrer.blocks.p!.text = [{ insert: "See the moved page.", attributes: { reference: { kind: "doc", path: "moved" } } }];
  await mkdir(join(root, "ref"));
  await writeFile(join(root, "ref", "doc.json"), serializeDocDocument(referrer));
  await indexDocSourceBestEffort(root, "ref/doc.json", referrer);
  await writeFile(join(root, "ref", "doc.json"), "{ not json");

  const outcomes = await recoverChangeSetJournals(root);
  expect(outcomes.map((r) => r.outcome)).toContain("conflict");
  const record = await readChangeSetRecord(root, moveId);
  expect(record.ok && record.changeset.conflict?.detail).toContain("link rewrite(s) failed");
});

test("annotation moves that began and are not marked done are a recorded conflict at recovery", async () => {
  const { root, id } = await setup();
  const record = await readChangeSetRecord(root, id);
  if (!record.ok) throw new Error(record.detail);
  await writeFile(join(root, ".changesets", `${id}.json`), `${JSON.stringify({ ...record.changeset, annotationMigrations: [{ fromDocPath: "alpha", toDocPath: "beta", blockIds: ["p"] }] }, null, 2)}\n`);
  await writeFile(join(root, ".changesets", `${id}.journal.json`), JSON.stringify({
    id, startedAt: "2026-12-02T14:05:11Z", resolvedBy: "pr-merged", treeOpsDone: [], migrationsStarted: true, migrationsDone: false,
    entries: record.changeset.entries.map((entry) => ({ ...entry, baseHash: null, beforeHash: null, done: true })),
  }));
  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["conflict"]);
  const after = await readChangeSetRecord(root, id);
  expect(after.ok && after.changeset).toMatchObject({ status: "open" });
  expect(after.ok && after.changeset.conflict?.detail).toContain("annotation moves began");
});

test("a recovery stopped inside its move back (after the rename, before the link rewrites) is a conflict at the next start, and the journal stays", async () => {
  const { root, moveId } = await stoppedAfterMove();
  // Recovery renames moved -> legacy, then dies before it rewrites the links back.
  const recovery = crashChild(root, "recover-after-rename", moveId, "/legacy");
  await recovery.exited;
  expect(recovery.signalCode).toBe("SIGKILL");
  expect(await exists(join(root, "legacy", "doc.json"))).toBe(true);

  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["conflict"]);
  const record = await readChangeSetRecord(root, moveId);
  expect(record.ok && record.changeset.status).toBe("open");
  expect(record.ok && record.changeset.conflict?.detail).toContain("stopped before it could finish");
  expect(await exists(join(root, ".changesets", `${moveId}.journal.json`))).toBe(true);
});

test("a declined change-set stays declined at later starts, and its kept journal goes", async () => {
  const { root, store, id } = await setup();
  const record = await readChangeSetRecord(root, id);
  if (!record.ok) throw new Error(record.detail);
  const staged = await store.changesetStage({ summary: "With a create", sessionId: "ses-demo", entries: record.changeset.entries, treeOps: [{ kind: "create-doc", docPath: "newpage", title: "New page", position: 1 }] });
  if (!staged.ok) throw new Error(staged.detail);
  const apply = crashChild(root, "accept-after-rename", staged.changeset.id, "/newpage/doc.json");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  // The create needs a person: a conflict, and the journal stays.
  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toContain("conflict");
  const journal = join(root, ".changesets", `${staged.changeset.id}.journal.json`);
  expect(await exists(journal)).toBe(true);

  const rejected = await rejectChangeSet(root, staged.changeset.id, { resolvedBy: "person" });
  expect(rejected.ok).toBe(true);
  expect(await exists(journal)).toBe(false);
  await recoverChangeSetJournals(root);
  const after = await readChangeSetRecord(root, staged.changeset.id);
  expect(after.ok && after.changeset).toMatchObject({ status: "declined", resolvedBy: "person" });
});

test("recovery in a second process skips the journal of an apply whose process still runs", async () => {
  const { root, id, before } = await setup();
  const apply = crashChild(root, "accept", id, "2");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  const applied = await page(root, "alpha");
  expect(applied.equals(before.alpha)).toBe(false);
  // The journal names a process that is still running: a live apply elsewhere.
  const live = Bun.spawn(["sleep", "30"]);
  try {
    const file = join(root, ".changesets", `${id}.journal.json`);
    const journal = JSON.parse(await readFile(file, "utf8"));
    await writeFile(file, JSON.stringify({ ...journal, owner: { pid: live.pid, startedAt: journal.startedAt, processStart: processStartStamp(live.pid) } }));
    expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["skipped"]);
    expect(await page(root, "alpha")).toEqual(applied);
    expect(await exists(file)).toBe(true);
  } finally {
    live.kill();
    await live.exited;
  }
  // Once that process is gone, recovery runs.
  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["restored"]);
  expect(await page(root, "alpha")).toEqual(before.alpha);
});

test("a stop in the middle of the annotation moves is a recorded conflict, the journal stays, and the next accept cannot erase it", async () => {
  const { root, store, id, before } = await setup();
  const alphaNotes = `${JSON.stringify({ schemaVersion: 1, annotations: [{ id: "ann-1", target: { kind: "block", blockId: "p" }, body: "Check this.", intent: "note", author: "ford", status: "open", createdAt: "2026-12-01T00:00:00.000Z" }] }, null, 2)}\n`;
  await writeFile(join(root, "alpha", "annotations.json"), alphaNotes);
  const record = await readChangeSetRecord(root, id);
  if (!record.ok) throw new Error(record.detail);
  const staged = await store.changesetStage({ summary: "With annotation moves", sessionId: "ses-demo", entries: record.changeset.entries, annotationMigrations: [{ fromDocPath: "alpha", toDocPath: "beta", blockIds: ["p"] }] });
  if (!staged.ok) throw new Error(staged.detail);
  // The moves write alpha's sidecar, then beta's: the stop comes after the first.
  const apply = crashChild(root, "accept-after-rename", staged.changeset.id, "/alpha/annotations.json");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  expect(await readFile(join(root, "alpha", "annotations.json"), "utf8")).not.toBe(alphaNotes);

  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["conflict"]);
  const after = await readChangeSetRecord(root, staged.changeset.id);
  expect(after.ok && after.changeset).toMatchObject({ status: "open" });
  expect(after.ok && after.changeset.conflict?.detail).toContain("annotation moves began");
  expect(await page(root, "alpha")).toEqual(before.alpha);
  expect(await exists(join(root, ".changesets", `${staged.changeset.id}.journal.json`))).toBe(true);
  // The next accept refuses while that journal is kept, so the recorded conflict is never erased.
  expect(await acceptChangeSet(root, staged.changeset.id, { resolvedBy: "pr-merged" })).toMatchObject({ ok: false, status: 409 });
  const kept = await readChangeSetRecord(root, staged.changeset.id);
  expect(kept.ok && kept.changeset.conflict?.detail).toContain("annotation moves began");
});

test("a reused pid is not the journal's owner: recovery runs when the start time differs", async () => {
  const { root, id, before } = await setup();
  const apply = crashChild(root, "accept", id, "2");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  const other = Bun.spawn(["sleep", "30"]);
  try {
    const file = join(root, ".changesets", `${id}.journal.json`);
    const journal = JSON.parse(await readFile(file, "utf8"));
    // The pid runs, but it is another process than the one that wrote the journal.
    await writeFile(file, JSON.stringify({ ...journal, owner: { pid: other.pid, startedAt: journal.startedAt, processStart: "Mon Jan  1 00:00:00 2001" } }));
    expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["restored"]);
    expect(await page(root, "alpha")).toEqual(before.alpha);
  } finally {
    other.kill();
    await other.exited;
  }
});

test("a stop inside an accept's own rollback, after the page move back, is a conflict that the next accept cannot erase", async () => {
  const { root, store, id } = await setup();
  await mkdir(join(root, "legacy"));
  await writeFile(join(root, "legacy", "doc.json"), serializeDocDocument(doc("legacy", "The legacy page opens here.")));
  const record = await readChangeSetRecord(root, id);
  if (!record.ok) throw new Error(record.detail);
  const staged = await store.changesetStage({ summary: "With a move", sessionId: "ses-demo", entries: record.changeset.entries, treeOps: [{ kind: "move-doc", from: "legacy", to: "moved", position: 1 }] });
  if (!staged.ok) throw new Error(staged.detail);
  // beta is locked by another session: the accept moves legacy, refuses at beta, and rolls back. It dies right
  // after the rollback renamed moved back to legacy, before that move's link rewrites.
  const apply = crashChild(root, "accept-after-rename", staged.changeset.id, "/legacy", ["--lock=beta"]);
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  expect(await exists(join(root, "legacy", "doc.json"))).toBe(true);

  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["conflict"]);
  const journal = join(root, ".changesets", `${staged.changeset.id}.journal.json`);
  expect(await exists(journal)).toBe(true);
  const kept = await readChangeSetRecord(root, staged.changeset.id);
  expect(kept.ok && kept.changeset.conflict?.detail).toContain("stopped before it could finish");

  // The next accept (a merged PR's next poll) refuses while the journal is kept: the conflict stays.
  const again = await acceptChangeSet(root, staged.changeset.id, { resolvedBy: "pr-merged" });
  expect(again).toMatchObject({ ok: false, status: 409 });
  const after = await readChangeSetRecord(root, staged.changeset.id);
  expect(after.ok && after.changeset).toMatchObject({ status: "open" });
  expect(after.ok && after.changeset.conflict?.detail).toContain("stopped before it could finish");
});

test("an all-done journal whose pages are back at their bytes before the apply is not recovered as applied", async () => {
  const { root, id, before } = await setup();
  const record = await readChangeSetRecord(root, id);
  if (!record.ok) throw new Error(record.detail);
  // As after a failed final write and a rollback that put the pages back but could not drop the journal.
  const sha = (bytes: Buffer) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
  await writeFile(join(root, ".changesets", `${id}.journal.json`), JSON.stringify({
    id, startedAt: "2026-12-02T14:05:11Z", resolvedBy: "pr-merged", treeOpsDone: [], migrationsDone: true,
    entries: record.changeset.entries.map((entry) => ({ ...entry, baseHash: null, beforeHash: sha(entry.docPath === "alpha" ? before.alpha : before.beta), done: true })),
  }));
  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).not.toContain("applied");
  const after = await readChangeSetRecord(root, id);
  expect(after.ok && after.changeset.status).toBe("open");
  expect(await page(root, "alpha")).toEqual(before.alpha);
});

/** alpha moves to moved and its edit applies there, then beta's edit. */
async function setupMoveThenEdit(extraOps: PositionedDocChangeSetTreeOp[] = []) {
  const world = await setup({ handWritten: true });
  const record = await readChangeSetRecord(world.root, world.id);
  if (!record.ok) throw new Error(record.detail);
  const [alpha, beta] = record.changeset.entries;
  const staged = await world.store.changesetStage({
    summary: "Move then edit", sessionId: "ses-demo", entries: [{ ...alpha!, docPath: "moved" }, beta!],
    treeOps: [{ kind: "move-doc", from: "alpha", to: "moved", position: 0 }, ...extraOps],
  });
  if (!staged.ok) throw new Error(staged.detail);
  return { ...world, id: staged.changeset.id };
}

test("a restart after the edit of a moved page puts the page back at its source with its exact bytes", async () => {
  const { root, id, before } = await setupMoveThenEdit();
  const apply = crashChild(root, "accept", id, "2");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  expect((await page(root, "moved")).toString()).toContain("changes on the branch");

  const outcomes = await recoverChangeSetJournals(root);
  expect(await page(root, "alpha")).toEqual(before.alpha);
  expect(await exists(join(root, "moved"))).toBe(false);
  expect(outcomes.map((r) => r.outcome)).toEqual(["restored"]);
  const proposals = await getBundleProposals(root, "alpha");
  expect(proposals.ok && proposals.proposals[0]!.status).toBe("staged");
});

test("recovery keeps a moved page someone edited after the stop, and the conflict names it at its source", async () => {
  const { root, id } = await setupMoveThenEdit();
  const apply = crashChild(root, "accept", id, "2");
  await apply.exited;
  const edited = `${JSON.stringify(doc("alpha", "Edited by hand after the stop."), null, 2)}\n`;
  await writeFile(join(root, "moved", "doc.json"), edited);

  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["conflict"]);
  expect((await page(root, "alpha")).toString()).toBe(edited);
  const record = await readChangeSetRecord(root, id);
  expect(record.ok && record.changeset.conflict?.detail).toContain("alpha changed after the interrupted apply");
});

test("recovery never writes a moved page's old bytes over a page the apply created at its source", async () => {
  const { root, id } = await setupMoveThenEdit([{ kind: "create-doc", docPath: "alpha", title: "New alpha", position: 1 }]);
  const apply = crashChild(root, "accept-after-rename", id, "/alpha/doc.json");
  await apply.exited;
  expect(apply.signalCode).toBe("SIGKILL");
  const live = { alpha: await page(root, "alpha"), moved: await page(root, "moved") };

  expect((await recoverChangeSetJournals(root)).map((r) => r.outcome)).toEqual(["conflict"]);
  expect({ alpha: await page(root, "alpha"), moved: await page(root, "moved") }).toEqual(live);
});

test("a rollback after the edit of a moved page puts the page back to its exact bytes", async () => {
  const { root, store, id, before } = await setupMoveThenEdit();
  expect(store.locks.acquire({ kind: "doc", path: "beta" }, "another-session").ok).toBe(true);

  const refused = await acceptChangeSet(root, id, { resolvedBy: "pr-merged" });
  expect(await page(root, "alpha")).toEqual(before.alpha);
  expect(refused).toMatchObject({ ok: false, status: 423, rolledBack: true });
});

import { watch } from "node:fs";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { auditCommand } from "@codecaine-ai/docs-cli/audit";
import { rescanAll } from "@codecaine-ai/docs-index/backlinks";
import {
  serializeDocDocument,
  type DocDocument,
} from "@codecaine-ai/docs-model/doc-schema";

import { undo_patch } from "../../agent-tools";
import { addBundleAnnotationReply } from "../../doc-ops";
import type { DocsChangeEvent } from "../../docs-events";
import { collectBundlePaths, walkDocsDir } from "../../docs-tree";
import { getStoredPatch, MAX_PATCHES_PER_ROOT } from "../../patch-ledger";
import { withPathLock } from "../../path-mutex";
import { stageBundleProposal } from "../../proposal-ops";
import { createDocsRoutes } from "../../routes";
import { createDocsStore } from "../../store";
import { acceptChangeSet } from "../changeset-ops";
import {
  createChangeSetRecord,
  listChangeSetRecords,
  readChangeSetRecord,
} from "../changesets-sidecar";

type Entry = { path: string; proposal_id: string };
type TreeOp =
  | { kind: "create-doc"; doc_path: string; title: string; position: number }
  | { kind: "delete-doc"; doc_path: string; position: number }
  | { kind: "move-doc"; from: string; to: string; position: number };

function document(path: string, level = 1): DocDocument {
  return {
    schemaVersion: 1,
    id: path.replaceAll("/", "-"),
    title: path,
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["h1"] },
      h1: {
        id: "h1",
        type: "heading",
        props: { level },
        text: [{ insert: path }],
        children: [],
      },
    },
  };
}

function auditCleanDocument(path: string): DocDocument {
  return {
    schemaVersion: 1,
    id: path.replaceAll("/", "-"),
    title: path,
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["p1"] },
      p1: {
        id: "p1",
        type: "paragraph",
        props: {},
        text: [{ insert: "Opening paragraph." }],
        children: [],
      },
    },
  };
}

describe("multi-document change-set operations", () => {
  let docsRoot: string;
  let store: ReturnType<typeof createDocsStore>;
  let app: ReturnType<typeof createDocsRoutes>;

  beforeEach(async () => {
    docsRoot = await mkdtemp(join(tmpdir(), "docs-server-changesets-"));
    store = createDocsStore(docsRoot);
    app = createDocsRoutes(store);
  });

  afterEach(async () => {
    await rm(docsRoot, { recursive: true, force: true });
  });

  async function writeDoc(path: string, doc = document(path)): Promise<string> {
    await mkdir(join(docsRoot, path), { recursive: true });
    const bytes = serializeDocDocument(doc);
    await writeFile(join(docsRoot, path, "doc.json"), bytes, "utf8");
    return bytes;
  }

  function postJson(path: string, body: unknown): Promise<Response> {
    return app.handle(
      new Request(`http://localhost${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  }

  function get(path: string): Promise<Response> {
    return app.handle(new Request(`http://localhost${path}`));
  }

  async function stage(
    path: string,
    level: number,
    summary = `Update ${path}`,
    annotationId?: string,
  ): Promise<any> {
    const response = await postJson("/api/proposals", {
      path,
      ops: [{ type: "updateBlock", blockId: "h1", props: { level } }],
      summary,
      session_id: "changeset-test",
      annotation_id: annotationId,
    });
    expect(response.status).toBe(201);
    return response.json();
  }

  async function addHeadingAnnotation(path: string): Promise<string> {
    const response = await postJson("/api/annotations", {
      path,
      target: { kind: "block", blockId: "h1" },
      body: "Update the heading",
      intent: "agent-request",
      author: "tester",
    });
    expect(response.status).toBe(201);
    const { annotation } = await response.json();
    return annotation.id;
  }

  function pauseAnnotationAttachment(path: string) {
    const dir = join(docsRoot, path);
    let unlock = () => {};
    const blocked = new Promise<void>((resolve) => { unlock = resolve; });
    const hold = withPathLock(join(dir, "annotations.json"), () => blocked);
    let reached = () => {};
    const written = new Promise<void>((resolve) => { reached = resolve; });
    const watcher = watch(dir, (_event, name) => {
      if (name === "proposals.json") reached();
    });
    return {
      written,
      async release() {
        watcher.close();
        unlock();
        await hold;
      },
    };
  }

  async function createChangeSet(
    summary: string,
    entries: Entry[],
    treeOps: TreeOp[] = [],
    extra: Record<string, unknown> = {},
  ): Promise<any> {
    const response = await postJson("/api/changesets", {
      summary,
      session_id: "changeset-test",
      entries,
      tree_ops: treeOps,
      ...extra,
    });
    expect(response.status).toBe(201);
    return response.json();
  }

  async function exists(path: string): Promise<boolean> {
    try {
      await access(path);
      return true;
    } catch {
      return false;
    }
  }

  test("sidecar create, list, and get round-trip; empty roots and unsafe ids are handled", async () => {
    expect(await listChangeSetRecords(docsRoot)).toEqual({ ok: true, changesets: [] });
    await mkdir(join(docsRoot, ".changesets"));
    expect(await listChangeSetRecords(docsRoot)).toEqual({ ok: true, changesets: [] });

    const created = await createChangeSetRecord(docsRoot, {
      summary: "Round trip",
      sessionId: "session-1",
      entries: [{ docPath: "10-guide", proposalId: "proposal-1" }],
      treeOps: [],
      annotationMigrations: [{
        fromDocPath: "10-guide",
        toDocPath: "20-guide",
        blockIds: ["block-1"],
        remap: { "block-1": "block-2" },
      }],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const listed = await listChangeSetRecords(docsRoot);
    expect(listed).toEqual({ ok: true, changesets: [created.changeset] });
    expect(await readChangeSetRecord(docsRoot, created.changeset.id)).toEqual(created);
    expect(created.changeset.annotationMigrations).toEqual([{
      fromDocPath: "10-guide",
      toDocPath: "20-guide",
      blockIds: ["block-1"],
      remap: { "block-1": "block-2" },
    }]);

    const invalid = await readChangeSetRecord(docsRoot, "../outside");
    expect(invalid).toMatchObject({ ok: false, status: 400 });

    await writeFile(join(docsRoot, ".changesets", "broken.json"), "{not-json\n", "utf8");
    expect(await readChangeSetRecord(docsRoot, "broken")).toMatchObject({ ok: false, status: 422 });
  });

  test("accept applies two docs, records one compound patch, and resolves the originating annotation", async () => {
    await writeDoc("10-a");
    await writeDoc("20-b");

    const annotationResponse = await postJson("/api/annotations", {
      path: "10-a",
      target: { kind: "block", blockId: "h1" },
      body: "Update both documents",
      intent: "agent-request",
      author: "tester",
    });
    expect(annotationResponse.status).toBe(201);
    const annotation = await annotationResponse.json() as any;

    const a = await stage("10-a", 2);
    const b = await stage("20-b", 3);
    const staged = await createChangeSet(
      "Apply both documents",
      [
        { path: "10-a", proposal_id: a.proposal.id },
        { path: "20-b", proposal_id: b.proposal.id },
      ],
      [],
      {
        annotation_id: annotation.annotation.id,
        annotation_doc_path: "10-a",
      },
    );

    const response = await postJson(`/api/changesets/${staged.changeset.id}/accept`, {
      session_id: "changeset-test",
    });
    expect(response.status).toBe(200);
    const accepted = await response.json() as any;
    expect(accepted.changeset.status).toBe("applied");
    expect(accepted.changeset.compound_patch_id).toBe(accepted.patch_id);

    const compound = getStoredPatch(accepted.patch_id);
    expect(compound).toMatchObject({ kind: "compound" });
    if (compound?.kind === "compound") {
      expect(compound.patchIds).toHaveLength(2);
      expect(compound.patchIds.every((id) => getStoredPatch(id)?.kind === "doc")).toBe(true);
      expect(compound.patchIds.map((id) => {
        const patch = getStoredPatch(id);
        return patch?.kind === "doc" ? patch.path : undefined;
      })).toEqual(["10-a", "20-b"]);
    }

    expect(JSON.parse(await readFile(join(docsRoot, "10-a", "doc.json"), "utf8"))
      .blocks.h1.props.level).toBe(2);
    expect(JSON.parse(await readFile(join(docsRoot, "20-b", "doc.json"), "utf8"))
      .blocks.h1.props.level).toBe(3);

    const annotations = JSON.parse(
      await readFile(join(docsRoot, "10-a", "annotations.json"), "utf8"),
    );
    expect(annotations.annotations[0]).toMatchObject({
      id: annotation.annotation.id,
      status: "resolved",
      agentRun: {
        sessionId: "changeset-test",
        patchId: accepted.patch_id,
        summary: "Apply both documents",
      },
    });
  });

  test("record changes publish corpus events and accept publishes one event per mutated doc", async () => {
    await writeDoc("10-a");
    const proposal = await stage("10-a", 2);
    const events: DocsChangeEvent[] = [];
    const unsubscribe = store.subscribeChanges((event) => events.push(event));
    try {
      const staged = await createChangeSet("Publish changes", [
        { path: "10-a", proposal_id: proposal.proposal.id },
      ]);
      expect(events).toHaveLength(1);
      expect(events[0]).toMatchObject({
        path: "",
        changedIds: [],
        actor: "changeset-test",
      });

      events.length = 0;
      const response = await postJson(`/api/changesets/${staged.changeset.id}/accept`, {
        session_id: "changeset-test",
      });
      expect(response.status).toBe(200);
      const accepted = await response.json() as any;
      expect(events).toEqual([
        {
          path: "10-a",
          changedIds: ["h1"],
          patchId: accepted.patch_id,
          actor: "changeset-test",
        },
        {
          path: "",
          changedIds: [],
          patchId: accepted.patch_id,
          actor: "changeset-test",
        },
      ]);
    } finally {
      unsubscribe();
    }
  });

  test("reject preserves every doc byte and rejects every staged proposal", async () => {
    const aBefore = await writeDoc("10-a");
    const bBefore = await writeDoc("20-b");
    const annotationResponses = await Promise.all([
      postJson("/api/annotations", {
        path: "10-a",
        target: { kind: "block", blockId: "h1" },
        body: "Update A",
        intent: "agent-request",
        author: "tester",
      }),
      postJson("/api/annotations", {
        path: "20-b",
        target: { kind: "block", blockId: "h1" },
        body: "Update B",
        intent: "agent-request",
        author: "tester",
      }),
    ]);
    expect(annotationResponses.map((response) => response.status)).toEqual([201, 201]);
    const [annotationA, annotationB] = await Promise.all(
      annotationResponses.map((response) => response.json() as Promise<any>),
    );
    const a = await stage("10-a", 2, "Update 10-a", annotationA.annotation.id);
    const b = await stage("20-b", 3, "Update 20-b", annotationB.annotation.id);
    const staged = await createChangeSet("Decline both", [
      { path: "10-a", proposal_id: a.proposal.id },
      { path: "20-b", proposal_id: b.proposal.id },
    ]);

    const response = await postJson(`/api/changesets/${staged.changeset.id}/reject`, {
      session_id: "changeset-test",
    });
    expect(response.status).toBe(200);
    expect((await response.json() as any).changeset.status).toBe("declined");
    expect(await readFile(join(docsRoot, "10-a", "doc.json"), "utf8")).toBe(aBefore);
    expect(await readFile(join(docsRoot, "20-b", "doc.json"), "utf8")).toBe(bBefore);

    for (const [path, id] of [["10-a", a.proposal.id], ["20-b", b.proposal.id]]) {
      const proposalsResponse = await get(`/api/proposals?path=${path}`);
      expect(proposalsResponse.status).toBe(200);
      const proposals = await proposalsResponse.json() as any;
      expect(proposals.proposals.find((proposal: any) => proposal.id === id)?.status).toBe("rejected");
    }

    for (const [path, id] of [
      ["10-a", annotationA.annotation.id],
      ["20-b", annotationB.annotation.id],
    ]) {
      const annotations = JSON.parse(
        await readFile(join(docsRoot, path, "annotations.json"), "utf8"),
      );
      expect(annotations.annotations.find((annotation: any) => annotation.id === id)).toMatchObject({
        status: "resolved",
        resolution: "Rejected in review.",
      });
    }
  });

  test("reject keeps an annotation open while another linked proposal remains staged", async () => {
    await writeDoc("10-a");
    const annotationResponse = await postJson("/api/annotations", {
      path: "10-a",
      target: { kind: "block", blockId: "h1" },
      body: "Choose one update",
      intent: "agent-request",
      author: "tester",
    });
    expect(annotationResponse.status).toBe(201);
    const annotation = await annotationResponse.json() as any;
    const first = await stage("10-a", 2, "First option", annotation.annotation.id);
    const second = await stage("10-a", 3, "Second option", annotation.annotation.id);
    const staged = await createChangeSet("Decline one option", [
      { path: "10-a", proposal_id: first.proposal.id },
    ]);

    const response = await postJson(`/api/changesets/${staged.changeset.id}/reject`, {
      session_id: "changeset-test",
    });
    expect(response.status).toBe(200);

    const annotations = JSON.parse(
      await readFile(join(docsRoot, "10-a", "annotations.json"), "utf8"),
    );
    expect(annotations.annotations[0]).toMatchObject({
      id: annotation.annotation.id,
      status: "open",
    });
    expect(annotations.annotations[0].resolution).toBeUndefined();

    const proposalsResponse = await get("/api/proposals?path=10-a");
    expect(proposalsResponse.status).toBe(200);
    const proposals = await proposalsResponse.json() as any;
    expect(proposals.proposals.find((proposal: any) => proposal.id === first.proposal.id)?.status)
      .toBe("rejected");
    expect(proposals.proposals.find((proposal: any) => proposal.id === second.proposal.id)?.status)
      .toBe("staged");
  });

  test("a stale third entry rolls back the accepted prefix byte-for-byte without a compound patch", async () => {
    const aBefore = await writeDoc("10-a");
    const bBefore = await writeDoc("20-b");
    await writeDoc("30-c");
    const a = await stage("10-a", 2);
    const b = await stage("20-b", 3);
    const c = await stage("30-c", 4);
    const staged = await createChangeSet("Rollback prefix", [
      { path: "10-a", proposal_id: a.proposal.id },
      { path: "20-b", proposal_id: b.proposal.id },
      { path: "30-c", proposal_id: c.proposal.id },
    ]);

    const poisoned = document("30-c");
    poisoned.title = "Changed after staging";
    await writeFile(join(docsRoot, "30-c", "doc.json"), serializeDocDocument(poisoned), "utf8");

    const response = await postJson(`/api/changesets/${staged.changeset.id}/accept`, {
      session_id: "changeset-test",
    });
    expect(response.status).toBe(409);
    const failed = await response.json() as any;
    expect(failed).toMatchObject({
      detail: "stale-proposal",
      failed_entry: { path: "30-c", proposal_id: c.proposal.id },
      rolled_back: true,
    });
    expect(failed.results.length).toBeGreaterThanOrEqual(3);
    expect(JSON.stringify(failed.results)).toContain(a.proposal.id);
    expect(JSON.stringify(failed.results)).toContain(b.proposal.id);
    expect(await readFile(join(docsRoot, "10-a", "doc.json"), "utf8")).toBe(aBefore);
    expect(await readFile(join(docsRoot, "20-b", "doc.json"), "utf8")).toBe(bBefore);

    const record = await readChangeSetRecord(docsRoot, staged.changeset.id);
    expect(record.ok && record.changeset).toMatchObject({ status: "open" });
    if (record.ok) expect(record.changeset.compoundPatchId).toBeUndefined();
  });

  test.each([
    { position: "on the first entry", withPrefix: false },
    { position: "after an applied prefix", withPrefix: true },
  ])("accept restores document and sidecar bytes when a linked annotation disappears $position", async ({ withPrefix }) => {
    const entries: Entry[] = [];
    if (withPrefix) {
      const path = "10-a";
      await writeDoc(path, document(path, 2));
      const annotationId = await addHeadingAnnotation(path);
      // The first proposal leaves the document hash unchanged, so both proposals can apply.
      for (const level of [2, 3]) {
        const { proposal } = await stage(path, level, "Update the heading", annotationId);
        entries.push({ path, proposal_id: proposal.id });
      }
    }
    const path = "20-b";
    await writeDoc(path);
    const { proposal } = await stage(path, 2, "Update the heading", await addHeadingAnnotation(path));
    entries.push({ path, proposal_id: proposal.id });
    const { changeset } = await createChangeSet("Update the heading", entries);
    await writeFile(join(docsRoot, path, "annotations.json"), '{"schemaVersion":1,"annotations":[]}');
    // Exercise compact proposals independently from the linked prefix annotation.
    if (!withPrefix) {
      const abs = join(docsRoot, path, "proposals.json");
      await writeFile(abs, JSON.stringify(JSON.parse(await readFile(abs, "utf8"))));
    }
    const files = [...new Set(entries.map((entry) => entry.path))].flatMap((docPath) =>
      ["annotations.json", "doc.json", "proposals.json"].map((name) => join(docsRoot, docPath, name)),
    );
    const before = await Promise.all(files.map((file) => readFile(file)));

    const response = await postJson(`/api/changesets/${changeset.id}/accept`, {
      session_id: "changeset-test",
    });
    expect(response.status).toBe(404);
    const after = await Promise.all(files.map((file) => readFile(file)));
    expect(files.filter((_, index) => !after[index].equals(before[index]))).toEqual([]);

    const record = await readChangeSetRecord(docsRoot, changeset.id);
    expect(record.ok && record.changeset).toMatchObject({ status: "open" });
    if (record.ok) expect(record.changeset.compoundPatchId).toBeUndefined();
    const failure = await response.json();
    expect(failure).toMatchObject({
      failed_entry: { path, proposal_id: proposal.id },
      rolled_back: true,
      results: entries.map((entry) => ({
        doc_path: entry.path,
        proposal_id: entry.proposal_id,
        ok: entry.path !== path,
        rolled_back: true,
      })),
    });
    expect(failure.rollback_failures).toBeUndefined();
  });

  test.each([
    { scenario: "after one accepted proposal", repeat: false },
    { scenario: "when intervening proposal bytes match an earlier write", repeat: true },
  ])("accept preserves intervening writes and reports sidecar conflicts $scenario", async ({ repeat }) => {
    const prefix = "10-a";
    const failed = "20-b";
    const originalDoc = await writeDoc(prefix, document(prefix, 2));
    const failedDoc = await writeDoc(failed);
    const annotationId = await addHeadingAnnotation(prefix);
    const first = await stage(prefix, 2, "Update the heading", annotationId);
    const second = repeat ? await stage(prefix, 3, "Update the heading again", annotationId) : undefined;
    const next = await stage(failed, 2, "Update the heading", await addHeadingAnnotation(failed));
    const { changeset } = await createChangeSet("Update headings", [
      { path: prefix, proposal_id: first.proposal.id },
      ...(second ? [{ path: prefix, proposal_id: second.proposal.id }] : []),
      { path: failed, proposal_id: next.proposal.id },
    ]);
    const failedAnnotations = join(docsRoot, failed, "annotations.json");
    await writeFile(failedAnnotations, '{"schemaVersion":1,"annotations":[]}');

    const prefixPause = repeat ? pauseAnnotationAttachment(prefix) : undefined;
    const failurePause = pauseAnnotationAttachment(failed);
    const response = postJson(`/api/changesets/${changeset.id}/accept`, { session_id: "changeset-test" });
    const prematureFinish = response.then(() => { throw new Error("Accept finished before the blocked entry"); });
    const sidecars = [join(docsRoot, prefix, "annotations.json"), join(docsRoot, prefix, "proposals.json")];
    let intervening: Buffer[];
    try {
      let earlierBytes: Buffer | undefined;
      if (prefixPause) {
        await Promise.race([prefixPause.written, prematureFinish]);
        earlierBytes = await readFile(sidecars[1]);
        await prefixPause.release();
      }
      await Promise.race([failurePause.written, prematureFinish]);
      // These writers share the per-file mutexes and can run outside the store lock.
      const reply = await addBundleAnnotationReply(docsRoot, prefix, annotationId, {
        body: "Keep this reply",
        author: "reviewer",
      });
      expect(reply.ok).toBe(true);
      if (earlierBytes) {
        await withPathLock(sidecars[1], () => writeFile(sidecars[1], earlierBytes));
      } else {
        const staged = await stageBundleProposal(docsRoot, prefix, {
          ops: [{ type: "updateBlock", blockId: "h1", props: { level: 3 } }],
          summary: "Keep this proposal",
        });
        expect(staged.ok).toBe(true);
      }
      intervening = await Promise.all(sidecars.map((file) => readFile(file)));
    } finally {
      await prefixPause?.release();
      await failurePause.release();
      await response;
    }

    const result = await response;
    expect(result.status).toBe(404);
    const rolledBackPrefix = { doc_path: prefix, rolled_back: false };
    const prefixConflicts = (proposalId: string) => [
      { kind: "annotation", doc_path: prefix, proposal_id: proposalId },
      { kind: "proposal", doc_path: prefix, proposal_id: proposalId },
    ];
    expect(await result.json()).toMatchObject({
      rolled_back: false,
      results: [rolledBackPrefix, ...(second ? [rolledBackPrefix] : []), { doc_path: failed, rolled_back: true }],
      rollback_failures: [
        ...(second ? prefixConflicts(second.proposal.id) : []),
        ...prefixConflicts(first.proposal.id),
      ],
    });
    expect(await Promise.all(sidecars.map((file) => readFile(file)))).toEqual(intervening);
    expect(await readFile(join(docsRoot, prefix, "doc.json"), "utf8")).toBe(originalDoc);
    expect(await readFile(join(docsRoot, failed, "doc.json"), "utf8")).toBe(failedDoc);
  });

  test("a retry in a fresh process refuses a partial rollback and preserves the concurrent proposal", async () => {
    const a = "10-a";
    const b = "20-b";
    await writeDoc(a);
    await writeDoc(b);
    const first = await stage(a, 2);
    const second = await stage(b, 3);
    const { changeset } = await createChangeSet("Update both headings", [
      { path: a, proposal_id: first.proposal.id },
      { path: b, proposal_id: second.proposal.id },
    ]);
    await writeDoc(b, document(b, 4));
    const acceptPath = `/api/changesets/${changeset.id}/accept`;

    async function postInFreshProcess(path: string, body: object) {
      const script = `
        import { createDocsRoutes } from ${JSON.stringify(import.meta.resolve("../../routes.ts"))};
        import { createDocsStore } from ${JSON.stringify(import.meta.resolve("../../store.ts"))};
        const [root, path, body] = process.argv.slice(1);
        const app = createDocsRoutes(createDocsStore(root));
        const response = await app.handle(new Request("http://localhost" + path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        }));
        console.log(JSON.stringify({ status: response.status, body: await response.json() }));
      `;
      const child = Bun.spawn(
        [process.execPath, "--no-env-file", "-e", script, docsRoot, path, JSON.stringify(body)],
        { stdout: "pipe", stderr: "inherit" },
      );
      const [output, exitCode] = await Promise.all([new Response(child.stdout).text(), child.exited]);
      expect(exitCode).toBe(0);
      return JSON.parse(output);
    }

    const release = Promise.withResolvers<void>();
    const hold = withPathLock(join(docsRoot, b, "proposals.json"), () => release.promise);
    const aAccepted = Promise.withResolvers<void>();
    const watcher = watch(join(docsRoot, a), (_event, name) => {
      if (name === "proposals.json") aAccepted.resolve();
    });
    const pending = postJson(acceptPath, {});
    let sibling;
    try {
      await Promise.race([aAccepted.promise, pending.then(() => {
        throw new Error("Accept finished before the concurrent proposal could be staged");
      })]);
      sibling = await postInFreshProcess("/api/proposals", {
        path: a,
        summary: "Keep this concurrent proposal",
        ops: [{ type: "updateBlock", blockId: "h1", props: { level: 3 } }],
      });
      expect(sibling.status).toBe(201);
    } finally {
      watcher.close();
      release.resolve();
      await hold;
      await pending;
    }

    const failure = await pending;
    expect(failure.status).toBe(409);
    expect(await failure.json()).toMatchObject({
      failed_entry: { path: b, proposal_id: second.proposal.id },
      rolled_back: false,
      rollback_failures: [expect.objectContaining({ kind: "proposal", proposal_id: first.proposal.id })],
    });
    await writeDoc(b);
    const retry = await postInFreshProcess(acceptPath, {});
    const [aBundle, bBundle, recordList, proposals] = await Promise.all(
      [`/api/bundle?path=${a}`, `/api/bundle?path=${b}`, "/api/changesets", `/api/proposals?path=${a}`]
        .map(async (path) => {
          const response = await get(path);
          expect(response.status).toBe(200);
          return response.json();
        }),
    );
    expect({
      retryStatus: retry.status,
      status: recordList.changesets[0]?.status,
      levels: [aBundle.doc.blocks.h1.props.level, bBundle.doc.blocks.h1.props.level],
      sibling: proposals.proposals.find((proposal: { id: string }) => proposal.id === sibling.body.proposal.id),
    }).toEqual({
      retryStatus: 409,
      status: "open",
      levels: [1, 1],
      sibling: expect.objectContaining({
        id: sibling.body.proposal.id,
        status: "staged",
        summary: "Keep this concurrent proposal",
        ops: [{ type: "updateBlock", blockId: "h1", props: { level: 3 } }],
      }),
    });
    expect(retry.body.detail).toContain("rollback");
  });

  test("create, delete, and move tree operations run at their declared positions", async () => {
    await writeDoc("10-entry");
    await writeDoc("20-delete");
    await writeFile(join(docsRoot, "20-delete", "notes.txt"), "sidecar bytes\n", "utf8");
    const movedBytes = await writeDoc("30-move");
    const proposal = await stage("10-entry", 2);
    const staged = await createChangeSet(
      "Tree operations",
      [{ path: "10-entry", proposal_id: proposal.proposal.id }],
      [
        { kind: "create-doc", doc_path: "05-created", title: "Created", position: 0 },
        { kind: "delete-doc", doc_path: "20-delete", position: 1 },
        { kind: "move-doc", from: "30-move", to: "40-moved", position: 1 },
      ],
    );

    const response = await postJson(`/api/changesets/${staged.changeset.id}/accept`, {
      session_id: "changeset-test",
    });
    expect(response.status).toBe(200);
    expect((await response.json() as any).changeset.status).toBe("applied");
    expect(JSON.parse(await readFile(join(docsRoot, "05-created", "doc.json"), "utf8")))
      .toMatchObject({ title: "Created", root: "root" });
    expect(await exists(join(docsRoot, "20-delete"))).toBe(false);
    expect(await exists(join(docsRoot, "30-move"))).toBe(false);
    expect(await readFile(join(docsRoot, "40-moved", "doc.json"), "utf8")).toBe(movedBytes);
  });

  test("a move that precedes a stale entry is moved back during rollback", async () => {
    const aBefore = await writeDoc("10-a");
    await writeDoc("20-c");
    const moverBefore = await writeDoc("30-mover");
    const a = await stage("10-a", 2);
    const c = await stage("20-c", 3);
    const staged = await createChangeSet(
      "Move then fail",
      [
        { path: "10-a", proposal_id: a.proposal.id },
        { path: "20-c", proposal_id: c.proposal.id },
      ],
      [{ kind: "move-doc", from: "30-mover", to: "40-relocated", position: 1 }],
    );

    const poisoned = document("20-c");
    poisoned.title = "Stale";
    await writeFile(join(docsRoot, "20-c", "doc.json"), serializeDocDocument(poisoned), "utf8");

    const response = await postJson(`/api/changesets/${staged.changeset.id}/accept`, {
      session_id: "changeset-test",
    });
    expect(response.status).toBe(409);
    expect((await response.json() as any).rolled_back).toBe(true);
    expect(await readFile(join(docsRoot, "10-a", "doc.json"), "utf8")).toBe(aBefore);
    expect(await readFile(join(docsRoot, "30-mover", "doc.json"), "utf8")).toBe(moverBefore);
    expect(await exists(join(docsRoot, "40-relocated"))).toBe(false);
  });

  test("overlapping accepts serialize without deadlock and the second returns a clean stale 409", async () => {
    await writeDoc("10-shared");
    const firstProposal = await stage("10-shared", 2, "First proposal");
    const secondProposal = await stage("10-shared", 3, "Second proposal");
    const firstSet = await createChangeSet("First set", [
      { path: "10-shared", proposal_id: firstProposal.proposal.id },
    ]);
    const secondSet = await createChangeSet("Second set", [
      { path: "10-shared", proposal_id: secondProposal.proposal.id },
    ]);

    const responses = await Promise.all([
      postJson(`/api/changesets/${firstSet.changeset.id}/accept`, {
        session_id: "changeset-test",
      }),
      postJson(`/api/changesets/${secondSet.changeset.id}/accept`, {
        session_id: "changeset-test",
      }),
    ]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 409]);
    const bodies = await Promise.all(responses.map((response) => response.json())) as any[];
    expect(bodies.find((_, index) => responses[index]?.status === 409)?.detail)
      .toBe("stale-proposal");
  }, 5_000);

  test("a later change-set stays undoable when a pending standalone accept finishes last", async () => {
    await writeDoc("guide");
    const standalone = await stage("guide", 2, "Update the guide", await addHeadingAnnotation("guide"));
    const editedPath = "batch-edit";
    const original = await writeDoc(editedPath);
    const edit = await stage(editedPath, 3);
    // One inverse for the edit, one per create, and one compound entry fill the ledger.
    const createdPaths = Array.from({ length: MAX_PATCHES_PER_ROOT - 2 }, (_, i) => `batch-${i}`);
    const { changeset } = await createChangeSet(
      "Create and edit pages",
      [{ path: editedPath, proposal_id: edit.proposal.id }],
      createdPaths.map((path) => ({ kind: "create-doc", doc_path: path, title: path, position: 0 })),
    );
    const pause = pauseAnnotationAttachment("guide");
    const accepting = postJson(`/api/proposals/${standalone.proposal.id}/accept`, {
      path: "guide", session_id: "changeset-test",
    });
    try {
      await Promise.race([
        pause.written,
        accepting.then(() => { throw new Error("Standalone accept finished before the annotation lock released"); }),
      ]);
      // The store serializes HTTP mutations for this root. Run the real accept
      // operation directly so the two ledger batches can overlap.
      expect(await acceptChangeSet(docsRoot, changeset.id)).toMatchObject({ ok: true });
    } finally {
      await pause.release();
      expect((await accepting).status).toBe(200);
    }
    const createdFiles = createdPaths.map((path) => join(docsRoot, path, "doc.json"));
    expect(await Promise.all(createdFiles.map(exists))).toEqual(createdPaths.map(() => true));
    const editedFile = Bun.file(join(docsRoot, editedPath, "doc.json"));
    expect((await editedFile.json()).blocks.h1.props.level).toBe(3);

    const undo = await postJson(`/api/changesets/${changeset.id}/undo`, {});
    const undone = await undo.json();
    expect({ status: undo.status, body: undone }).toMatchObject({
      status: 200, body: { changeset: { status: "open" } },
    });
    expect(await editedFile.text()).toBe(original);
    expect(await Promise.all(createdFiles.map(exists))).toEqual(createdPaths.map(() => false));
    expect((await Bun.file(join(docsRoot, "guide", "doc.json")).json()).blocks.h1.props.level).toBe(2);
  });

  test("change-set undo restores both docs exactly and reopens the record", async () => {
    const aBefore = await writeDoc("10-a");
    const bBefore = await writeDoc("20-b");
    const a = await stage("10-a", 2);
    const b = await stage("20-b", 3);
    const staged = await createChangeSet("Undo both", [
      { path: "10-a", proposal_id: a.proposal.id },
      { path: "20-b", proposal_id: b.proposal.id },
    ]);
    const acceptedResponse = await postJson(`/api/changesets/${staged.changeset.id}/accept`, {
      session_id: "changeset-test",
    });
    expect(acceptedResponse.status).toBe(200);
    const accepted = await acceptedResponse.json() as any;

    const undoResponse = await postJson(`/api/changesets/${staged.changeset.id}/undo`, {
      session_id: "changeset-test",
    });
    expect(undoResponse.status).toBe(200);
    const undone = await undoResponse.json() as any;
    expect(undone.changeset.status).toBe("open");
    expect(undone.changeset.resolved_at).toBeUndefined();
    expect(undone.changeset.compound_patch_id).toBeUndefined();
    expect(getStoredPatch(accepted.patch_id)).toBeUndefined();
    expect(await readFile(join(docsRoot, "10-a", "doc.json"), "utf8")).toBe(aBefore);
    expect(await readFile(join(docsRoot, "20-b", "doc.json"), "utf8")).toBe(bBefore);

    const listedResponse = await get("/api/changesets");
    expect(listedResponse.status).toBe(200);
    const listed = await listedResponse.json() as any;
    const view = listed.changesets.find((item: any) => item.id === staged.changeset.id);
    expect(view.progress).toEqual({ accepted: 0, total: 2 });
    expect(view.entries.map((entry: any) => entry.status)).toEqual(["staged", "staged"]);
    expect(view.entries.map((entry: any) => entry.stale)).toEqual([false, false]);
  });

  test("the existing undo_patch tool batches a compound id newest-first", async () => {
    const aBefore = await writeDoc("10-a");
    const bBefore = await writeDoc("20-b");
    const a = await stage("10-a", 2);
    const b = await stage("20-b", 3);
    const staged = await createChangeSet("Tool undo", [
      { path: "10-a", proposal_id: a.proposal.id },
      { path: "20-b", proposal_id: b.proposal.id },
    ]);
    const acceptedResponse = await postJson(`/api/changesets/${staged.changeset.id}/accept`, {
      session_id: "changeset-test",
    });
    expect(acceptedResponse.status).toBe(200);
    const accepted = await acceptedResponse.json() as any;
    const compound = getStoredPatch(accepted.patch_id);
    expect(compound?.kind).toBe("compound");

    const result = await undo_patch(docsRoot, accepted.patch_id);
    expect(result).toMatchObject({ ok: true, kind: "compound" });
    if (result.ok && result.kind === "compound" && compound?.kind === "compound") {
      expect(result.undonePatchIds).toEqual([...compound.patchIds].reverse());
    }
    expect(getStoredPatch(accepted.patch_id)).toBeUndefined();
    expect(await readFile(join(docsRoot, "10-a", "doc.json"), "utf8")).toBe(aBefore);
    expect(await readFile(join(docsRoot, "20-b", "doc.json"), "utf8")).toBe(bBefore);
  });

  test("an individually accepted entry counts as progress and is excluded from the compound patch", async () => {
    await writeDoc("10-a");
    await writeDoc("20-b");
    const a = await stage("10-a", 2);
    const b = await stage("20-b", 3);
    const staged = await createChangeSet("Partial review", [
      { path: "10-a", proposal_id: a.proposal.id },
      { path: "20-b", proposal_id: b.proposal.id },
    ]);

    const individualResponse = await postJson(`/api/proposals/${a.proposal.id}/accept`, {
      path: "10-a",
      session_id: "changeset-test",
    });
    expect(individualResponse.status).toBe(200);
    const individual = await individualResponse.json() as any;

    const partialResponse = await get(`/api/changesets?path=${encodeURIComponent("10-a")}`);
    expect(partialResponse.status).toBe(200);
    const partial = await partialResponse.json() as any;
    expect(partial.changesets).toHaveLength(1);
    expect(partial.changesets[0].progress).toEqual({ accepted: 1, total: 2 });

    const acceptResponse = await postJson(`/api/changesets/${staged.changeset.id}/accept`, {
      session_id: "changeset-test",
    });
    expect(acceptResponse.status).toBe(200);
    const accepted = await acceptResponse.json() as any;
    const compound = getStoredPatch(accepted.patch_id);
    expect(compound).toMatchObject({ kind: "compound" });
    if (compound?.kind === "compound") {
      expect(compound.patchIds).toHaveLength(1);
      expect(compound.patchIds).not.toContain(individual.patch_id);
    }
    expect(accepted.changeset.progress).toEqual({ accepted: 2, total: 2 });

    const undoResponse = await postJson(`/api/changesets/${staged.changeset.id}/undo`, {
      session_id: "changeset-test",
    });
    expect(undoResponse.status).toBe(200);
    const undone = await undoResponse.json() as any;
    expect(undone.changeset.progress).toEqual({ accepted: 1, total: 2 });
    expect(undone.changeset.entries.map((entry: any) => entry.status)).toEqual([
      "accepted",
      "staged",
    ]);
  });

  test(".changesets is invisible to the docs tree, CLI audit, and backlinks walk", async () => {
    await writeDoc("10-guide", auditCleanDocument("10-guide"));
    await mkdir(join(docsRoot, ".changesets", "ghost"), { recursive: true });
    await writeFile(join(docsRoot, ".changesets", "record.json"), "{not-json\n", "utf8");
    await writeFile(join(docsRoot, ".changesets", "ghost", "doc.json"), "{not-json\n", "utf8");

    const tree = await walkDocsDir(docsRoot);
    expect(collectBundlePaths(tree)).toEqual(["10-guide"]);

    const audit = await auditCommand(docsRoot);
    expect(audit.findings).toEqual([]);
    expect(audit.errorCount).toBe(0);

    const backlinks = await rescanAll(docsRoot);
    expect(backlinks.sourcesScanned).toBe(1);
    expect(backlinks.refsIndexed).toBe(0);
  });
});

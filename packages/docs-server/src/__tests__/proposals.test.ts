import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";

import { getBacklinksDb, hasBacklinksDb } from "../backlinks-cache";
import { getStoredPatch, MAX_PATCHES_PER_ROOT, recordCompoundPatch, recordDocPatch, withPatchBatch } from "../patch-ledger";
import { createDocsRoutes } from "../routes";
import { createDocsStore } from "../store";
import { pageHash } from "./fixtures/page-hash";

const SAMPLE_DOC = {
  schemaVersion: 1,
  id: "sample",
  title: "Sample",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["h1"] },
    h1: {
      id: "h1",
      type: "heading",
      props: { level: 1 },
      text: [{ insert: "Title" }],
      children: [],
    },
  },
};

describe("proposal staging routes", () => {
  let docsRoot: string;
  let app: ReturnType<typeof createDocsRoutes>;

  beforeEach(async () => {
    docsRoot = await mkdtemp(join(tmpdir(), "docs-server-proposals-"));
    await mkdir(join(docsRoot, "guide"), { recursive: true });
    await writeFile(join(docsRoot, "guide", "doc.json"), JSON.stringify(SAMPLE_DOC), "utf8");
    app = createDocsRoutes(createDocsStore(docsRoot));
  });

  afterEach(async () => {
    if (hasBacklinksDb(docsRoot)) await getBacklinksDb(docsRoot);
    await rm(docsRoot, { recursive: true, force: true });
  });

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
    summary: string,
    level: number,
    extra: Record<string, unknown> = {},
  ): Promise<{ response: Response; body: any }> {
    const response = await postJson("/api/proposals", {
      path: "guide",
      ops: [{ type: "updateBlock", blockId: "h1", props: { level } }],
      summary,
      session_id: "agent-session",
      ...extra,
    });
    return { response, body: await response.json() };
  }

  const drawing = {
    type: "insertBlock", blockId: "drawing", parentId: "root", index: 1, blockType: "html",
    props: { html: "<p>Diagram</p>", title: "Old diagram", caption: "Old caption" },
  } satisfies DocOp;
  const clip = {
    type: "insertBlock", blockId: "clip", parentId: "root", index: 1, blockType: "video",
    props: { url: "https://vimeo.com/76979871", title: "Old clip" },
  } satisfies DocOp;

  async function seedPendingProposal(ops: DocOp[]) {
    const proposal = {
      id: "pending", ops, summary: "Add visuals", changedBlockIds: ["root", "drawing", "clip"],
      baseHash: await pageHash(docsRoot, "guide"), status: "staged", createdAt: "2026-08-17T00:00:00.000Z",
    };
    await writeFile(join(docsRoot, "guide", "proposals.json"), JSON.stringify({ schemaVersion: 1, proposals: [proposal] }));
  }

  test("editor proposals preserve copied media through staging, acceptance and undo", async () => {
    const copy = { ...drawing, props: { ...drawing.props, title: "HTML diagram" } };
    const ops = [copy, clip];
    const staged = await postJson("/api/proposals", { path: "guide", summary: "Paste visuals", ops });
    expect(staged.status).toBe(201);
    const { proposal } = await staged.json();
    expect(proposal.ops).toEqual(ops);
    const accepted = await postJson(`/api/proposals/${proposal.id}/accept`, { path: "guide" });
    expect(accepted.status).toBe(200);
    const file = join(docsRoot, "guide", "doc.json");
    const page = JSON.parse(await readFile(file, "utf8"));
    expect(page.blocks.drawing.props).toEqual(copy.props);
    expect(page.blocks.clip.props).toEqual(clip.props);
    const { patch_id } = await accepted.json();
    expect((await postJson("/api/undo", { patch_id })).status).toBe(200);
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual(SAMPLE_DOC);
  });

  test("editor proposals still reject unknown properties and malformed legacy values", async () => {
    for (const patch of [{ caption: 42 }, { stray: "text" }, { title: false }]) {
      const invalid = { ...drawing, props: { ...drawing.props, ...patch } };
      const response = await postJson("/api/proposals", { path: "guide", summary: "Add visual", ops: [clip, invalid] });
      expect(response.status).toBe(400);
    }
    expect(await (await get("/api/proposals?path=guide")).json()).toMatchObject({ proposals: [] });
  });

  test("accept replays retired properties from a pending proposal", async () => {
    await seedPendingProposal([drawing, clip]);
    const accepted = await postJson("/api/proposals/pending/accept", { path: "guide" });
    expect(accepted.status).toBe(200);
    const page = JSON.parse(await readFile(join(docsRoot, "guide", "doc.json"), "utf8"));
    expect(page.blocks.drawing.props).toEqual(drawing.props);
    expect(page.blocks.clip.props).toEqual(clip.props);
  });

  test("accept still checks the full stored schema and leaves an invalid proposal pending", async () => {
    await seedPendingProposal([drawing, { ...clip, props: { ...clip.props, title: 42 } }]);
    const accepted = await postJson("/api/proposals/pending/accept", { path: "guide" });
    expect(accepted.status).toBe(400);
    expect(await accepted.json()).toMatchObject({ issues: [{ path: "$.op.props.title" }] });
    expect(JSON.parse(await readFile(join(docsRoot, "guide", "doc.json"), "utf8"))).toEqual(SAMPLE_DOC);
    const listed = await get("/api/proposals?path=guide");
    expect(await listed.json()).toMatchObject({ proposals: [{ id: "pending", status: "staged" }] });
  });

  test("refusing a stale acceptance keeps the previous compound undo available", async () => {
    const staged = await stage("change heading", 2);
    expect(staged.response.status).toBe(201);
    const ids = Array.from({ length: MAX_PATCHES_PER_ROOT }, (_, i) => `retained-member-${i}`);
    await withPatchBatch(docsRoot, async (keep) => {
      for (const id of ids) recordDocPatch(id, "guide", [], "fixture-hash", docsRoot);
      recordCompoundPatch("retained-compound", ids, docsRoot);
      keep("retained-compound");
    });
    const response = await postJson(`/api/proposals/${staged.body.proposal.id}/accept`, {
      path: "guide", expected_hash: "stale",
    });
    expect(response.status).toBe(409);
    expect(getStoredPatch("retained-compound", docsRoot)).toMatchObject({ patchIds: ids });
  });

  test("stage then accept updates the doc and annotation, and offers Undo", async () => {
    const annotationRes = await postJson("/api/annotations", {
      path: "guide",
      target: { kind: "block", blockId: "h1" },
      body: "Raise this heading",
      intent: "agent-request",
      author: "tester",
    });
    expect(annotationRes.status).toBe(201);
    const annotation = (await annotationRes.json()) as { annotation: { id: string } };

    const staged = await stage("Raise heading level", 2, {
      annotation_id: annotation.annotation.id,
      alias: "heading-review",
    });
    expect(staged.response.status).toBe(201);
    expect(staged.body.proposal).toMatchObject({
      status: "staged",
      summary: "Raise heading level",
      changedBlockIds: ["h1"],
      annotationId: annotation.annotation.id,
      alias: "heading-review",
      sessionId: "agent-session",
    });

    const beforeAccept = JSON.parse(await readFile(join(docsRoot, "guide", "doc.json"), "utf8"));
    expect(beforeAccept.blocks.h1.props.level).toBe(1);

    const acceptRes = await postJson(`/api/proposals/${staged.body.proposal.id}/accept`, {
      path: "guide",
      session_id: "agent-session",
    });
    expect(acceptRes.status).toBe(200);
    const accepted = (await acceptRes.json()) as any;
    expect(accepted.proposal.status).toBe("accepted");
    expect(accepted.patch_id).toBeTruthy();
    expect(accepted.doc.blocks.h1.props.level).toBe(2);

    const persisted = JSON.parse(await readFile(join(docsRoot, "guide", "doc.json"), "utf8"));
    expect(persisted.blocks.h1.props.level).toBe(2);
    const annotations = JSON.parse(
      await readFile(join(docsRoot, "guide", "annotations.json"), "utf8"),
    );
    expect(annotations.annotations[0]).toMatchObject({
      id: annotation.annotation.id,
      status: "resolved",
      agentRun: {
        sessionId: "agent-session",
        patchId: accepted.patch_id,
        summary: "Raise heading level",
        changedIds: ["h1"],
      },
    });

    const undo = await postJson("/api/undo", { patch_id: accepted.patch_id });
    expect(undo.status).toBe(200);
    expect(JSON.parse(await readFile(join(docsRoot, "guide", "doc.json"), "utf8"))).toEqual(beforeAccept);
  });

  test("a standalone accept refused for a missing annotation leaves the proposal staged", async () => {
    const created = await postJson("/api/annotations", {
      path: "guide",
      target: { kind: "block", blockId: "h1" },
      body: "Raise this heading",
      intent: "agent-request",
      author: "tester",
    });
    expect(created.status).toBe(201);
    const { annotation } = await created.json();
    const staged = await stage("Raise heading", 2, { annotation_id: annotation.id });
    expect(staged.response.status).toBe(201);
    const docPath = join(docsRoot, "guide", "doc.json");
    const proposalsPath = join(docsRoot, "guide", "proposals.json");
    const annotationsPath = join(docsRoot, "guide", "annotations.json");
    await writeFile(annotationsPath, ' { "schemaVersion": 1, "annotations": [] }\n');
    const paths = [docPath, proposalsPath, annotationsPath];
    const before = await Promise.all(paths.map((path) => readFile(path)));

    const accept = await postJson(`/api/proposals/${staged.body.proposal.id}/accept`, {
      path: "guide",
      expected_hash: staged.body.hash,
    });
    expect(accept.status).toBe(404);
    const { proposals } = await (await get("/api/proposals?path=guide")).json();
    expect(proposals[0].status).toBe("staged");
    expect(await Promise.all(paths.map((path) => readFile(path)))).toEqual(before);
  });

  test("accept refuses a proposal after the document hash changes", async () => {
    const staged = await stage("Raise heading", 2);
    expect(staged.response.status).toBe(201);

    const competing = await postJson("/api/ops", {
      path: "guide",
      expected_hash: await pageHash(docsRoot, "guide"),
      ops: [{ type: "updateBlock", blockId: "h1", props: { level: 3 } }],
      session_id: "other-session",
    });
    expect(competing.status).toBe(200);

    const acceptRes = await postJson(`/api/proposals/${staged.body.proposal.id}/accept`, {
      path: "guide",
      session_id: "agent-session",
    });
    expect(acceptRes.status).toBe(409);
    expect(await acceptRes.json()).toMatchObject({ detail: "stale-proposal" });
    const persisted = JSON.parse(await readFile(join(docsRoot, "guide", "doc.json"), "utf8"));
    expect(persisted.blocks.h1.props.level).toBe(3);
  });

  test("reject marks the proposal rejected without touching the document", async () => {
    const staged = await stage("Raise heading", 2);
    const rejectRes = await postJson(`/api/proposals/${staged.body.proposal.id}/reject`, {
      path: "guide",
      session_id: "agent-session",
    });
    expect(rejectRes.status).toBe(200);
    expect(await rejectRes.json()).toMatchObject({ proposal: { status: "rejected" } });

    const persisted = JSON.parse(await readFile(join(docsRoot, "guide", "doc.json"), "utf8"));
    expect(persisted.blocks.h1.props.level).toBe(1);
  });

  test("reject resolves its driving annotation with the review note", async () => {
    const annotationRes = await postJson("/api/annotations", {
      path: "guide",
      target: { kind: "block", blockId: "h1" },
      body: "Raise this heading",
      intent: "agent-request",
      author: "tester",
    });
    expect(annotationRes.status).toBe(201);
    const annotation = (await annotationRes.json()) as { annotation: { id: string } };

    const staged = await stage("Raise heading", 2, {
      annotation_id: annotation.annotation.id,
    });
    const rejectRes = await postJson(`/api/proposals/${staged.body.proposal.id}/reject`, {
      path: "guide",
      session_id: "review-session",
    });
    expect(rejectRes.status).toBe(200);

    const annotations = JSON.parse(
      await readFile(join(docsRoot, "guide", "annotations.json"), "utf8"),
    ) as { annotations: Array<{ id: string; status: string; resolution?: string }> };
    expect(
      annotations.annotations.find((item) => item.id === annotation.annotation.id),
    ).toMatchObject({
      status: "resolved",
      resolution: "Rejected in review.",
    });
  });

  test("reject leaves the driving annotation open while another staged proposal remains", async () => {
    const annotationRes = await postJson("/api/annotations", {
      path: "guide",
      target: { kind: "block", blockId: "h1" },
      body: "Choose a heading level",
      intent: "agent-request",
      author: "tester",
    });
    expect(annotationRes.status).toBe(201);
    const annotation = (await annotationRes.json()) as { annotation: { id: string } };

    const first = await stage("Use level two", 2, {
      annotation_id: annotation.annotation.id,
    });
    const second = await stage("Use level three", 3, {
      annotation_id: annotation.annotation.id,
    });
    expect(second.response.status).toBe(201);

    const rejectRes = await postJson(`/api/proposals/${first.body.proposal.id}/reject`, {
      path: "guide",
      session_id: "review-session",
    });
    expect(rejectRes.status).toBe(200);

    const annotations = JSON.parse(
      await readFile(join(docsRoot, "guide", "annotations.json"), "utf8"),
    ) as { annotations: Array<{ id: string; status: string; resolution?: string }> };
    expect(
      annotations.annotations.find((item) => item.id === annotation.annotation.id),
    ).toMatchObject({
      status: "open",
    });
    expect(
      annotations.annotations.find((item) => item.id === annotation.annotation.id)?.resolution,
    ).toBeUndefined();
  });

  for (const caller of ["proposal", "change-set"]) {
    test.each([
      ["accepted", undefined],
      ["rejected", "Rejected in review."],
      ["unrelated staged", "Rejected in review."],
    ])(`${caller} reject preserves the review outcome when the sibling is %s`, async (sibling, resolution) => {
      const annotationRes = await postJson("/api/annotations", {
        path: "guide",
        target: { kind: "block", blockId: "h1" },
        body: "Choose a heading level",
        intent: "agent-request",
        author: "tester",
      });
      expect(annotationRes.status).toBe(201);
      const { annotation } = await annotationRes.json();

      const alternative = await stage("Use level two", 2, {
        annotation_id: sibling === "unrelated staged" ? undefined : annotation.id,
      });
      expect(alternative.response.status).toBe(201);
      if (sibling === "accepted" || sibling === "rejected") {
        const action = sibling === "accepted" ? "accept" : "reject";
        const review = await postJson(`/api/proposals/${alternative.body.proposal.id}/${action}`, {
          path: "guide",
          resolve_annotation: false,
          session_id: "review-session",
        });
        expect(review.status).toBe(200);
        expect(await review.json()).toMatchObject({ proposal: { status: sibling } });
      }

      const target = await stage("Use level three", 3, { annotation_id: annotation.id });
      expect(target.response.status).toBe(201);
      if (caller === "proposal") {
        const response = await postJson(`/api/proposals/${target.body.proposal.id}/reject`, {
          path: "guide",
          session_id: "review-session",
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ proposal: { status: "rejected" } });
      } else {
        const staged = await postJson("/api/changesets", {
          summary: "Review heading",
          entries: [{ path: "guide", proposal_id: target.body.proposal.id }],
          session_id: "review-session",
        });
        expect(staged.status).toBe(201);
        const { changeset } = await staged.json();
        const response = await postJson(`/api/changesets/${changeset.id}/reject`, {
          session_id: "review-session",
        });
        expect(response.status).toBe(200);
        expect(await response.json()).toMatchObject({ changeset: { status: "declined" } });
      }

      const annotations = await get("/api/annotations?path=guide");
      expect(annotations.status).toBe(200);
      const listed = await annotations.json();
      expect(listed.annotations.annotations[0]).toMatchObject({
        id: annotation.id,
        status: "resolved",
      });
      expect(listed.annotations.annotations[0].resolution).toBe(resolution);
    });
  }

  test("stage refuses ops that fail the in-memory dry run and writes no sidecar entry", async () => {
    const response = await postJson("/api/proposals", {
      path: "guide",
      ops: [{ type: "updateBlock", blockId: "missing", props: { level: 2 } }],
      summary: "Invalid proposal",
      session_id: "agent-session",
    });
    expect(response.status).toBe(400);
    const body = (await response.json()) as { detail: string; issues?: unknown[] };
    expect(body.detail).toContain("failed to apply");
    expect(body.issues?.length).toBeGreaterThan(0);

    const listRes = await get("/api/proposals?path=guide");
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toMatchObject({ proposals: [] });
  });

  test("accepting one competing proposal computes stale:true for the other without changing its stored status", async () => {
    const first = await stage("Use level two", 2);
    const second = await stage("Use level three", 3);
    expect(first.response.status).toBe(201);
    expect(second.response.status).toBe(201);

    const acceptRes = await postJson(`/api/proposals/${first.body.proposal.id}/accept`, {
      path: "guide",
      session_id: "agent-session",
    });
    expect(acceptRes.status).toBe(200);

    const listRes = await get("/api/proposals?path=guide");
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as { proposals: Array<any> };
    expect(listed.proposals.find((p) => p.id === first.body.proposal.id)).toMatchObject({
      status: "accepted",
      stale: false,
    });
    expect(listed.proposals.find((p) => p.id === second.body.proposal.id)).toMatchObject({
      status: "staged",
      stale: true,
    });

    const sidecar = JSON.parse(
      await readFile(join(docsRoot, "guide", "proposals.json"), "utf8"),
    );
    const storedSecond = sidecar.proposals.find((p: any) => p.id === second.body.proposal.id);
    expect(storedSecond.status).toBe("staged");
    expect(storedSecond.stale).toBeUndefined();
  });
});

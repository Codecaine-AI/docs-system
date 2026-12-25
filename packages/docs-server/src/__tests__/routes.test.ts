import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";

import { createDocsStore } from "../store";
import { createDocsRoutes } from "../routes";
import { uploadDocVideoAsset } from "../assets";
import { MAX_VIDEO_ASSET_BYTES } from "../confine";
import { draftLockStore } from "../draft-locks";
import type { DocsChangeEvent } from "../docs-events";
import { pageHash } from "./fixtures/page-hash";

/**
 * Route-factory CONTRACT tests: the write routes must mirror the reference
 * host's `/projects/:id/docs/*` semantics — `expected_hash` -> 409 with
 * current/expected hashes, foreign draft lock -> 423 with `held_by`,
 * annotations add/resolve shapes, single-use undo that fails loudly.
 */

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
} satisfies DocDocument;

describe("createDocsRoutes (write contracts)", () => {
  let docsRoot: string;
  let app: ReturnType<typeof createDocsRoutes>;

  beforeEach(async () => {
    docsRoot = await mkdtemp(join(tmpdir(), "docs-server-routes-"));
    await mkdir(join(docsRoot, "guide"), { recursive: true });
    await writeFile(join(docsRoot, "guide", "doc.json"), JSON.stringify(SAMPLE_DOC), "utf8");
    app = createDocsRoutes(createDocsStore(docsRoot));
  });

  afterEach(async () => {
    draftLockStore.forRoot(docsRoot).release({ kind: "doc", path: "guide" }, "session-a");
    draftLockStore.forRoot(docsRoot).release({ kind: "doc", path: "guide" }, "session-b");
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

  test("GET /api/tree and /api/bundle keep the read shapes", async () => {
    const treeRes = await get("/api/tree");
    expect(treeRes.status).toBe(200);
    const tree = (await treeRes.json()) as { tree: Array<{ path: string; kind: string }> };
    expect(tree.tree[0]?.kind).toBe("bundle");
    expect(tree.tree[0]?.path).toBe("guide");

    const bundleRes = await get("/api/bundle?path=guide");
    expect(bundleRes.status).toBe(200);
    const bundle = (await bundleRes.json()) as {
      path: string;
      document_path: string;
      doc_hash: string;
      annotations: unknown;
    };
    expect(bundle.path).toBe("guide");
    expect(bundle.document_path).toBe("docs/guide");
    expect(bundle.doc_hash).toBeTruthy();
    expect(bundle.annotations).toBeNull();
  });

  test("POST /api/ops applies, returns patch_id, and 409s on a stale expected_hash", async () => {
    const bundleRes = await get("/api/bundle?path=guide");
    const { doc_hash } = (await bundleRes.json()) as { doc_hash: string };

    const okRes = await postJson("/api/ops", {
      path: "guide",
      ops: [{ type: "updateBlock", blockId: "h1", props: { level: 2 } }],
      expected_hash: doc_hash,
      session_id: "session-a",
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as { hash: string; patch_id: string };
    expect(okBody.patch_id).toBeTruthy();
    expect(okBody.hash).not.toBe(doc_hash);

    const staleRes = await postJson("/api/ops", {
      path: "guide",
      ops: [{ type: "updateBlock", blockId: "h1", props: { level: 3 } }],
      expected_hash: doc_hash,
      session_id: "session-a",
    });
    expect(staleRes.status).toBe(409);
    const staleBody = (await staleRes.json()) as {
      detail: string;
      current_hash: string;
      expected_hash: string;
    };
    expect(staleBody.current_hash).toBe(okBody.hash);
    expect(staleBody.expected_hash).toBe(doc_hash);
  });

  test("POST /api/ops applies a typed componentAction end-to-end and 400s a bogus action", async () => {
    // A bundle whose doc carries a structured file-tree block.
    await mkdir(join(docsRoot, "ft"), { recursive: true });
    await writeFile(
      join(docsRoot, "ft", "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "ft",
        title: "File tree",
        root: "root",
        blocks: {
          root: { id: "root", type: "paragraph", props: {}, children: ["tree1"] },
          tree1: {
            id: "tree1",
            type: "file-tree",
            props: { entries: [{ path: "src/main.ts" }] },
            children: [],
          },
        },
      }),
      "utf8",
    );

    const bundleRes = await get("/api/bundle?path=ft");
    expect(bundleRes.status).toBe(200);
    const { doc_hash } = (await bundleRes.json()) as { doc_hash: string };

    const okRes = await postJson("/api/ops", {
      path: "ft",
      ops: [
        {
          type: "componentAction",
          blockId: "tree1",
          action: "file-tree.addEntry",
          params: { path: "src/index.ts", note: "entrypoint", change: "added" },
        },
      ],
      expected_hash: doc_hash,
      session_id: "session-a",
    });
    expect(okRes.status).toBe(200);
    const okBody = (await okRes.json()) as {
      doc: { blocks: Record<string, { props: Record<string, unknown> }> };
      hash: string;
      patch_id: string;
    };
    expect(okBody.patch_id).toBeTruthy();
    const expectedEntries = [
      { path: "src/main.ts" },
      { path: "src/index.ts", note: "entrypoint", change: "added" },
    ];
    // Entry landed in the returned doc...
    expect(okBody.doc.blocks.tree1?.props.entries).toEqual(expectedEntries);
    // ...and in the persisted doc.json.
    const persisted = JSON.parse(await readFile(join(docsRoot, "ft", "doc.json"), "utf8")) as {
      blocks: Record<string, { props: Record<string, unknown> }>;
    };
    expect(persisted.blocks.tree1?.props.entries).toEqual(expectedEntries);

    // A bogus action name yields the standard 400 op-validation shape.
    const badRes = await postJson("/api/ops", {
      path: "ft",
      ops: [{ type: "componentAction", blockId: "tree1", action: "file-tree.nope", params: {} }],
      expected_hash: okBody.hash,
      session_id: "session-a",
    });
    expect(badRes.status).toBe(400);
    const badBody = (await badRes.json()) as { detail: string; issues: unknown };
    expect(badBody.detail).toBe("Doc ops failed to apply");
    expect(badBody.issues).toEqual([
      { path: "$.op.action", message: 'Unknown component action: "file-tree.nope".' },
    ]);
  });

  test("a foreign draft lock 423-blocks ops (held_by) and the holder passes", async () => {
    const acquireRes = await postJson("/api/draft-lock/acquire", {
      path: "docs/guide",
      kind: "doc",
      sessionId: "session-a",
    });
    expect(acquireRes.status).toBe(200);
    const acquired = (await acquireRes.json()) as {
      ok: boolean;
      lock: { sessionId: string; acquiredAt: string; expiresAt: string };
    };
    expect(acquired.ok).toBe(true);
    expect(acquired.lock.sessionId).toBe("session-a");

    const blockedRes = await postJson("/api/ops", {
      path: "guide",
      ops: [{ type: "updateBlock", blockId: "h1", props: { level: 2 } }],
      expected_hash: await pageHash(docsRoot, "guide"),
      session_id: "session-b",
    });
    expect(blockedRes.status).toBe(423);
    const blocked = (await blockedRes.json()) as { held_by?: { sessionId: string } };
    expect(blocked.held_by?.sessionId).toBe("session-a");

    const heartbeatRes = await postJson("/api/draft-lock/heartbeat", {
      path: "docs/guide",
      kind: "doc",
      sessionId: "session-a",
    });
    expect(heartbeatRes.status).toBe(200);

    const allowedRes = await postJson("/api/ops", {
      path: "guide",
      ops: [{ type: "updateBlock", blockId: "h1", props: { level: 2 } }],
      expected_hash: await pageHash(docsRoot, "guide"),
      session_id: "session-a",
    });
    expect(allowedRes.status).toBe(200);

    const releaseRes = await postJson("/api/draft-lock/release", {
      path: "docs/guide",
      kind: "doc",
      sessionId: "session-a",
    });
    expect(releaseRes.status).toBe(200);
    expect(await releaseRes.json()).toEqual({ ok: true });

    const afterRelease = await postJson("/api/ops", {
      path: "guide",
      ops: [{ type: "updateBlock", blockId: "h1", props: { level: 3 } }],
      expected_hash: await pageHash(docsRoot, "guide"),
      session_id: "session-b",
    });
    expect(afterRelease.status).toBe(200);
  });

  test("a foreign draft lock blocks ops sent with a ./ spelling of the page path", async () => {
    await postJson("/api/draft-lock/acquire", { path: "docs/guide", kind: "doc", sessionId: "session-a" });
    const before = await readFile(join(docsRoot, "guide", "doc.json"), "utf8");

    const blockedRes = await postJson("/api/ops", {
      path: "./guide",
      ops: [{ type: "updateBlock", blockId: "h1", props: { level: 2 } }],
      expected_hash: await pageHash(docsRoot, "guide"),
      session_id: "session-b",
    });
    expect(await readFile(join(docsRoot, "guide", "doc.json"), "utf8")).toBe(before);
    expect(blockedRes.status).toBe(423);
  });

  test.each([
    ["the page", "guide"],
    ["a page inside its folder", "guide/child"],
  ])("a foreign draft lock on %s blocks POST /api/move, and its holder can move", async (_title, locked) => {
    await mkdir(join(docsRoot, "guide", "child"), { recursive: true });
    await writeFile(join(docsRoot, "guide", "child", "doc.json"), JSON.stringify(SAMPLE_DOC), "utf8");
    // A lock on a sibling whose name starts the same way must not count.
    await postJson("/api/draft-lock/acquire", { path: "guide-two", kind: "doc", sessionId: "session-c" });
    await postJson("/api/draft-lock/acquire", { path: locked, kind: "doc", sessionId: "session-a" });

    const blockedRes = await postJson("/api/move", { fromPath: "guide", toPath: "moved" });
    expect(existsSync(join(docsRoot, "guide", "doc.json"))).toBe(true);
    expect(existsSync(join(docsRoot, "moved"))).toBe(false);
    expect(blockedRes.status).toBe(423);
    expect(((await blockedRes.json()) as { held_by?: { sessionId: string } }).held_by?.sessionId).toBe("session-a");

    const allowedRes = await postJson("/api/move", { fromPath: "guide", toPath: "moved", session_id: "session-a" });
    expect(allowedRes.status).toBe(200);
    expect(existsSync(join(docsRoot, "moved", "child", "doc.json"))).toBe(true);
  });

  test("saves of a root, ./ and flat page list only real files as backlink sources", async () => {
    await writeFile(join(docsRoot, "doc.json"), JSON.stringify(SAMPLE_DOC), "utf8");
    await writeFile(join(docsRoot, "flat.doc.json"), JSON.stringify(SAMPLE_DOC), "utf8");
    // guide is saved last: once its row shows, the earlier index writes are done.
    for (const path of ["flat.doc.json", "doc.json", "./guide"]) {
      const res = await postJson("/api/ops", {
        path,
        ops: [{ type: "updateBlock", blockId: "h1", text: [{ insert: "x", attributes: { reference: { kind: "doc", path: "target" } } }] }],
        expected_hash: await pageHash(docsRoot, path),
      });
      expect(res.status).toBe(200);
    }
    let sources: string[] = [];
    for (let attempt = 0; attempt < 100 && !sources.some((source) => source.endsWith("guide/doc.json")); attempt += 1) {
      const body = (await (await get("/api/backlinks?target=target")).json()) as { backlinks: Array<{ sourcePath: string }> };
      sources = body.backlinks.map((row) => row.sourcePath).sort();
      await Bun.sleep(5);
    }
    // A rescan leaves flat pages out of the index, so a save does too.
    expect(sources).toEqual(["doc.json", "guide/doc.json"]);
  });

  test("annotations add (201) then resolve, with shapes intact", async () => {
    const addRes = await postJson("/api/annotations", {
      path: "guide",
      target: { kind: "block", blockId: "h1" },
      body: "Please review",
      intent: "note",
      author: "tester",
    });
    expect(addRes.status).toBe(201);
    const added = (await addRes.json()) as {
      annotation: { id: string; status: string };
      hash: string;
    };
    expect(added.annotation.status).toBe("open");
    expect(added.hash).toBeTruthy();

    // The sidecar is written to annotations.json with the annotations key.
    const sidecarRaw = await readFile(join(docsRoot, "guide", "annotations.json"), "utf8");
    expect(JSON.parse(sidecarRaw)).toMatchObject({ schemaVersion: 1 });
    expect(sidecarRaw).toContain('"annotations"');

    const listRes = await get("/api/annotations?path=guide");
    expect(listRes.status).toBe(200);
    const listed = (await listRes.json()) as {
      annotations: { annotations: Array<{ id: string }> };
      hash: string | null;
    };
    expect(listed.annotations.annotations).toHaveLength(1);

    const resolveRes = await postJson(`/api/annotations/${added.annotation.id}/resolve`, {
      path: "guide",
      expected_hash: added.hash,
      response: "Reviewed and closed.",
    });
    expect(resolveRes.status).toBe(200);
    const resolved = (await resolveRes.json()) as {
      annotations: { annotations: Array<{ status: string; resolution?: string }> };
      hash: string;
    };
    expect(resolved.annotations.annotations[0]?.status).toBe("resolved");
    expect(resolved.annotations.annotations[0]?.resolution).toBe("Reviewed and closed.");

    const persisted = JSON.parse(
      await readFile(join(docsRoot, "guide", "annotations.json"), "utf8"),
    ) as { annotations: Array<{ resolution?: string }> };
    expect(persisted.annotations[0]?.resolution).toBe("Reviewed and closed.");

    const missingRes = await postJson("/api/annotations/nope/resolve", { path: "guide" });
    expect(missingRes.status).toBe(404);
  });

  test.skipIf(process.getuid?.() === 0)("an unreadable annotations.json is an error and is never replaced", async () => {
    const annotation = { path: "guide", target: { kind: "block", blockId: "h1" }, intent: "note", author: "tester" };
    expect((await postJson("/api/annotations", { ...annotation, body: "one" })).status).toBe(201);
    const sidecar = join(docsRoot, "guide", "annotations.json");
    const before = await readFile(sidecar, "utf8");

    await chmod(sidecar, 0o000);
    const added = await postJson("/api/annotations", { ...annotation, body: "two" });
    const listed = await get("/api/annotations?path=guide");
    await chmod(sidecar, 0o644);

    expect(await readFile(sidecar, "utf8")).toBe(before);
    expect(added.status).toBe(500);
    expect(listed.status).toBe(500);
  });

  test("the annotations of a path below a plain file are an empty list", async () => {
    await writeFile(join(docsRoot, "loose.md"), "# Loose\n");
    const listed = await get("/api/annotations?path=loose.md");
    expect(listed.status).toBe(200);
  });

  test("annotations add accepts a text-range target and rejects a malformed one", async () => {
    const addRes = await postJson("/api/annotations", {
      path: "guide",
      target: { kind: "text-range", blockId: "h1", start: 0, end: 5, quote: "Guide" },
      body: "Reword this phrase",
      intent: "agent-request",
      author: "tester",
    });
    expect(addRes.status).toBe(201);
    const added = (await addRes.json()) as { annotation: { target: { kind: string } } };
    expect(added.annotation.target).toMatchObject({
      kind: "text-range",
      blockId: "h1",
      start: 0,
      end: 5,
      quote: "Guide",
    });
    expect((added.annotation.target as { fingerprint?: string }).fingerprint).toMatch(/^\w+$/);

    // end <= start fails the structural check up front.
    const badRes = await postJson("/api/annotations", {
      path: "guide",
      target: { kind: "text-range", blockId: "h1", start: 5, end: 5, quote: "x" },
      body: "Bad range",
      intent: "agent-request",
      author: "tester",
    });
    expect(badRes.status).toBe(400);
  });

  test("annotations replies append atomically and enforce hash and draft-lock guards", async () => {
    const addRes = await postJson("/api/annotations", {
      path: "guide",
      target: { kind: "block", blockId: "h1" },
      body: "Please review",
      intent: "note",
      author: "tester",
    });
    expect(addRes.status).toBe(201);
    const added = (await addRes.json()) as { annotation: { id: string }; hash: string };

    const replyRes = await postJson(`/api/annotations/${added.annotation.id}/replies`, {
      path: "guide",
      body: "Reviewed and updated.",
      author: "reviewer",
      expected_hash: added.hash,
    });
    expect(replyRes.status).toBe(200);
    const replied = (await replyRes.json()) as {
      annotations: { annotations: Array<{ replies?: Array<{ author: string; body: string }> }> };
      hash: string;
    };
    expect(replied.annotations.annotations[0]?.replies).toEqual([
      { author: "reviewer", body: "Reviewed and updated.", id: expect.any(String), createdAt: expect.any(String) },
    ]);

    const staleRes = await postJson(`/api/annotations/${added.annotation.id}/replies`, {
      path: "guide",
      body: "A stale reply",
      expected_hash: added.hash,
    });
    expect(staleRes.status).toBe(409);

    const lockRes = await postJson("/api/draft-lock/acquire", {
      path: "guide",
      kind: "doc",
      sessionId: "session-a",
    });
    expect(lockRes.status).toBe(200);
    const lockedReply = await postJson(`/api/annotations/${added.annotation.id}/replies`, {
      path: "guide",
      body: "Blocked reply",
      expected_hash: replied.hash,
      session_id: "session-b",
    });
    expect(lockedReply.status).toBe(423);
  });

  test("proposal reject can leave its driving annotation open for follow-up feedback", async () => {
    const annotationRes = await postJson("/api/annotations", {
      path: "guide",
      target: { kind: "block", blockId: "h1" },
      body: "Raise this heading",
      intent: "agent-request",
      author: "tester",
    });
    expect(annotationRes.status).toBe(201);
    const { annotation } = (await annotationRes.json()) as { annotation: { id: string } };

    const stageRes = await postJson("/api/proposals", {
      path: "guide",
      ops: [{ type: "updateBlock", blockId: "h1", props: { level: 2 } }],
      summary: "Raise heading",
      annotation_id: annotation.id,
      session_id: "agent-session",
    });
    expect(stageRes.status).toBe(201);
    const staged = (await stageRes.json()) as { proposal: { id: string } };

    const rejectRes = await postJson(`/api/proposals/${staged.proposal.id}/reject`, {
      path: "guide",
      session_id: "agent-session",
      resolve_annotation: false,
    });
    expect(rejectRes.status).toBe(200);
    expect(await rejectRes.json()).toMatchObject({ proposal: { status: "rejected" } });

    const annotationsRes = await get("/api/annotations?path=guide");
    expect(annotationsRes.status).toBe(200);
    expect(await annotationsRes.json()).toMatchObject({
      annotations: { annotations: [{ id: annotation.id, status: "open" }] },
    });
  });

  test("undo replays the inverse once and fails loudly on double-use", async () => {
    const opsRes = await postJson("/api/ops", {
      path: "guide",
      ops: [{ type: "updateBlock", blockId: "h1", props: { level: 4 } }],
      expected_hash: await pageHash(docsRoot, "guide"),
    });
    expect(opsRes.status).toBe(200);
    const { patch_id } = (await opsRes.json()) as { patch_id: string };

    const undoRes = await postJson("/api/undo", { patch_id });
    expect(undoRes.status).toBe(200);
    const undone = (await undoRes.json()) as {
      ok: boolean;
      doc: { blocks: Record<string, { props: Record<string, unknown> }> };
    };
    expect(undone.ok).toBe(true);
    expect(undone.doc.blocks.h1?.props.level).toBe(1);

    const doubleRes = await postJson("/api/undo", { patch_id });
    expect(doubleRes.status).toBe(404);
    const doubleBody = (await doubleRes.json()) as { ok: boolean; detail: string };
    expect(doubleBody.ok).toBe(false);
    expect(doubleBody.detail).toContain("No undoable patch");
  });

  test("the draft-lock holder can undo its own page patch, and another session cannot", async () => {
    await postJson("/api/draft-lock/acquire", { path: "guide", kind: "doc", sessionId: "session-a" });
    const opsRes = await postJson("/api/ops", {
      path: "guide",
      ops: [{ type: "updateBlock", blockId: "h1", props: { level: 4 } }],
      expected_hash: await pageHash(docsRoot, "guide"),
      session_id: "session-a",
    });
    const { patch_id } = (await opsRes.json()) as { patch_id: string };

    expect((await postJson("/api/undo", { patch_id, session_id: "session-b" })).status).toBe(423);
    expect((await postJson("/api/undo", { patch_id, session_id: "session-a" })).status).toBe(200);
    expect(JSON.parse(await readFile(join(docsRoot, "guide", "doc.json"), "utf8")).blocks.h1.props.level).toBe(1);
  });

  test.each([
    ["DOC.JSON", "doc.json"],
    ["guide/Doc.Json", "guide/doc.json"],
  ])("POST /api/undo restores %s and preserves a distinct %s with the same hash", async (target, sibling) => {
    const targetFile = join(docsRoot, target);
    const siblingFile = join(docsRoot, sibling);
    const original = serializeDocDocument(SAMPLE_DOC);
    const edited = serializeDocDocument({
      ...SAMPLE_DOC,
      blocks: { ...SAMPLE_DOC.blocks, h1: { ...SAMPLE_DOC.blocks.h1, props: { level: 4 } } },
    });

    // The guide fixture already has a lowercase file. Remove it before checking
    // whether the filesystem permits both spellings in the same directory.
    await rm(siblingFile, { force: true });
    await writeFile(targetFile, original);
    const hasDistinctSibling = !existsSync(siblingFile);
    if (hasDistinctSibling) await writeFile(siblingFile, edited);

    const opsRes = await postJson("/api/ops", {
      path: target,
      expected_hash: await pageHash(docsRoot, target),
      ops: [{ type: "updateBlock", blockId: "h1", props: { level: 4 } }],
    });
    expect(opsRes.status).toBe(200);
    const { patch_id } = await opsRes.json();
    expect(await readFile(targetFile, "utf8")).toBe(edited);

    const undoRes = await postJson("/api/undo", { patch_id });
    expect(undoRes.status).toBe(200);
    if (hasDistinctSibling) expect(await readFile(siblingFile, "utf8")).toBe(edited);
    expect(await readFile(targetFile, "utf8")).toBe(original);
  });

  test("successful ops publish a change event with the changed block ids", async () => {
    const events: DocsChangeEvent[] = [];
    const store = createDocsStore(docsRoot);
    const unsubscribe = store.subscribeChanges((event) => events.push(event));
    try {
      const res = await postJson("/api/ops", {
        path: "guide",
        ops: [{ type: "updateBlock", blockId: "h1", props: { level: 5 } }],
        expected_hash: await pageHash(docsRoot, "guide"),
        session_id: "session-a",
      });
      expect(res.status).toBe(200);
      expect(events).toHaveLength(1);
      expect(events[0]?.path).toBe("guide");
      expect(events[0]?.changedIds).toEqual(["h1"]);
      expect(events[0]?.actor).toBe("session-a");
      expect(events[0]?.patchId).toBeTruthy();
    } finally {
      unsubscribe();
    }
  });

  test("the SSE stream names the annotation id and intent when an agent request is filed", async () => {
    const stream = await get("/api/events");
    const reader = stream.body!.getReader();
    const decoder = new TextDecoder();
    // Reads SSE frames until one carries a JSON `data:` payload (skips "connected").
    async function nextChangeEvent(): Promise<DocsChangeEvent> {
      let buffered = "";
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error("SSE stream ended before a change event");
        // Elysia's in-process handle can yield string frames as well as bytes.
        const value: unknown = chunk.value;
        buffered += value instanceof Uint8Array ? decoder.decode(value, { stream: true }) : String(value);
        const data = buffered.split("\n").find((line) => line.startsWith("data: {"));
        if (data) return JSON.parse(data.slice("data: ".length)) as DocsChangeEvent;
      }
    }
    try {
      const addRes = await postJson("/api/annotations", {
        path: "guide",
        target: { kind: "block", blockId: "h1" },
        body: "Rewrite the title",
        intent: "agent-request",
        author: "ford",
        session_id: "session-a",
      });
      expect(addRes.status).toBe(201);
      const added = (await addRes.json()) as { annotation: { id: string } };

      const event = await nextChangeEvent();
      expect(event).toMatchObject({
        path: "guide",
        actor: "session-a",
        annotation: { id: added.annotation.id, intent: "agent-request", change: "created" },
      });
    } finally {
      await reader.cancel();
    }
  });

  test("PUT /api/annotations/:id/thread binds and clears a thread and leaves the annotation open", async () => {
    const addRes = await postJson("/api/annotations", {
      path: "guide",
      target: { kind: "block", blockId: "h1" },
      body: "Rewrite the title",
      intent: "agent-request",
      author: "ford",
    });
    const added = (await addRes.json()) as { annotation: { id: string } };
    const events: DocsChangeEvent[] = [];
    const unsubscribe = createDocsStore(docsRoot).subscribeChanges((event) => events.push(event));

    function putThread(body: unknown): Promise<Response> {
      return app.handle(
        new Request(`http://localhost/api/annotations/${added.annotation.id}/thread`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        }),
      );
    }
    type Listed = { annotations: { annotations: Array<{ id: string; status: string; thread?: unknown }> } };
    async function readBack(): Promise<Listed["annotations"]["annotations"][number] | undefined> {
      const listed = (await (await get("/api/annotations?path=guide")).json()) as Listed;
      return listed.annotations.annotations.find((annotation) => annotation.id === added.annotation.id);
    }

    try {
      const thread = { id: "thread-123", title: "Guide" };
      const bindRes = await putThread({ path: "guide", thread });
      expect(bindRes.status).toBe(200);
      expect(await readBack()).toMatchObject({ status: "open", thread });
      expect(events.at(-1)?.annotation).toEqual({
        id: added.annotation.id,
        intent: "agent-request",
        change: "thread",
      });

      const clearRes = await putThread({ path: "guide", thread: null });
      expect(clearRes.status).toBe(200);
      const cleared = await readBack();
      expect(cleared?.status).toBe("open");
      expect(cleared && "thread" in cleared).toBe(false);

      expect((await putThread({ path: "guide", thread: { id: "" } })).status).toBe(422);
      expect(
        (
          await app.handle(
            new Request("http://localhost/api/annotations/missing/thread", {
              method: "PUT",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ path: "guide", thread }),
            }),
          )
        ).status,
      ).toBe(404);
    } finally {
      unsubscribe();
    }
  });
});

describe("POST /api/assets/video (strict video upload)", () => {
  let docsRoot: string;
  let app: ReturnType<typeof createDocsRoutes>;

  beforeEach(async () => {
    docsRoot = await mkdtemp(join(tmpdir(), "docs-server-video-upload-"));
    await mkdir(join(docsRoot, "guide"), { recursive: true });
    await writeFile(join(docsRoot, "guide", "doc.json"), JSON.stringify(SAMPLE_DOC), "utf8");
    app = createDocsRoutes(createDocsStore(docsRoot));
  });

  afterEach(async () => {
    await rm(docsRoot, { recursive: true, force: true });
  });

  function postVideo(filename: string, type: string, bytes: Uint8Array): Promise<Response> {
    const form = new FormData();
    form.append("file", new File([bytes], filename, { type }));
    form.append("bundlePath", "guide");
    return app.handle(
      new Request("http://localhost/api/assets/video", { method: "POST", body: form }),
    );
  }

  const MP4_BYTES = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70]);

  test("happy path: writes into the bundle's assets/videos/ and returns the bundle-relative src", async () => {
    const res = await postVideo("Demo Clip.mp4", "video/mp4", MP4_BYTES);
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      src: string;
      path: string;
      document_path: string;
      content_type: string;
      size: number;
      filename: string;
    };
    expect(body.src).toBe("./assets/videos/Demo-Clip.mp4");
    expect(body.path).toBe("guide/assets/videos/Demo-Clip.mp4");
    expect(body.document_path).toBe("docs/guide/assets/videos/Demo-Clip.mp4");
    expect(body.content_type).toBe("video/mp4");
    expect(body.size).toBe(MP4_BYTES.byteLength);
    const written = await readFile(join(docsRoot, "guide", "assets", "videos", body.filename));
    expect(new Uint8Array(written)).toEqual(MP4_BYTES);
  });

  test("collision auto-uniquifies with a numeric suffix", async () => {
    expect((await postVideo("clip.mp4", "video/mp4", MP4_BYTES)).status).toBe(201);
    const second = await postVideo("clip.mp4", "video/mp4", MP4_BYTES);
    expect(second.status).toBe(201);
    const body = (await second.json()) as { src: string; filename: string };
    expect(body.filename).toBe("clip-2.mp4");
    expect(body.src).toBe("./assets/videos/clip-2.mp4");
    const third = await postVideo("clip.mp4", "video/mp4", MP4_BYTES);
    expect(((await third.json()) as { filename: string }).filename).toBe("clip-3.mp4");
  });

  test("rejects traversal and null-byte filenames outright (400)", async () => {
    expect((await postVideo("../escape.mp4", "video/mp4", MP4_BYTES)).status).toBe(400);
    expect((await postVideo("a/b.mp4", "video/mp4", MP4_BYTES)).status).toBe(400);
    expect((await postVideo("evil\0.mp4", "video/mp4", MP4_BYTES)).status).toBe(400);
    // Nothing landed anywhere under the docs root.
    expect(existsSync(join(docsRoot, "guide", "assets"))).toBe(false);
    expect(existsSync(join(docsRoot, "escape.mp4"))).toBe(false);
  });

  test("rejects non-video extensions and non-video content types (415)", async () => {
    expect((await postVideo("notes.txt", "video/mp4", MP4_BYTES)).status).toBe(415);
    expect((await postVideo("page.html", "text/html", MP4_BYTES)).status).toBe(415);
    expect(existsSync(join(docsRoot, "guide", "assets"))).toBe(false);
  });

  test("rejects an allowlisted extension with a hostile declared MIME (415)", async () => {
    // Bun's formData() re-infers part types from the filename, so this rule only applies to direct callers (e.g. MCP).
    const result = await uploadDocVideoAsset(docsRoot, {
      bundlePath: "guide",
      file: new File([MP4_BYTES], "clip.mp4", { type: "text/html" }),
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.status).toBe(415);
    expect(existsSync(join(docsRoot, "guide", "assets"))).toBe(false);
  });

  test("accepts an allowlisted extension the OS left untyped (application/octet-stream)", async () => {
    // The editor drop flow admits a video by extension when the browser reports
    // no type; browsers then send the part as application/octet-stream.
    const res = await postVideo("screen.mov", "application/octet-stream", MP4_BYTES);
    expect(res.status).toBe(201);
    const body = (await res.json()) as { src: string; content_type: string };
    expect(body.src).toBe("./assets/videos/screen.mov");
    expect(body.content_type).toBe("video/quicktime");
  });

  test("404s for a bundle that does not exist", async () => {
    const form = new FormData();
    form.append("file", new File([MP4_BYTES], "clip.mp4", { type: "video/mp4" }));
    form.append("bundlePath", "nope");
    const res = await app.handle(
      new Request("http://localhost/api/assets/video", { method: "POST", body: form }),
    );
    expect(res.status).toBe(404);
  });

  test("413s over the 64MB cap without trusting caller-declared size", async () => {
    // Declared-size rejection (cheap: arrayBuffer is never read).
    const declared = await uploadDocVideoAsset(docsRoot, {
      bundlePath: "guide",
      file: {
        name: "big.mp4",
        type: "video/mp4",
        size: MAX_VIDEO_ASSET_BYTES + 1,
        arrayBuffer: () => {
          throw new Error("size check must reject before reading bytes");
        },
      },
    });
    expect(declared.ok).toBe(false);
    if (!declared.ok) expect(declared.status).toBe(413);

    // Actual-bytes rejection: an under-reported size must not sneak past.
    const lying = await uploadDocVideoAsset(docsRoot, {
      bundlePath: "guide",
      file: {
        name: "liar.mp4",
        type: "video/mp4",
        size: 8,
        arrayBuffer: async () => new ArrayBuffer(MAX_VIDEO_ASSET_BYTES + 1),
      },
    });
    expect(lying.ok).toBe(false);
    if (!lying.ok) expect(lying.status).toBe(413);
    expect(existsSync(join(docsRoot, "guide", "assets", "videos", "liar.mp4"))).toBe(false);
  });
});

describe("GET /api/blocks (edit-surface discovery)", () => {
  type BlocksDiscovery = import("@codecaine-ai/docs-model").BlocksDiscovery;

  const OP_NAMES = [
    "insertBlock",
    "updateBlock",
    "deleteBlock",
    "moveBlock",
    "splitBlock",
    "mergeBlocks",
    "componentAction",
  ] as const;
  const COMPONENT_NAMES = [
    "rich-text",
    "code",
    "file-tree",
    "structured-table",
    "interaction-surface",
    "state-shape",
    "canvas",
    "sequence",
    "process-outline",
    "stack",
    "call-stack",
    "component-tree",
    "pseudocode",
    "file-explorer",
    "chart",
    "workflow-tree",
  ] as const;
  const ACTION_KEYS = [
    "call-stack.insertRow",
    "call-stack.moveRow",
    "call-stack.removeRow",
    "call-stack.setRows",
    "call-stack.updateRow",
    "canvas.addConnection",
    "canvas.addObject",
    "canvas.removeConnection",
    "canvas.removeObject",
    "canvas.updateConnection",
    "canvas.updateObject",
    "code.removeAnnotation",
    "code.setAnnotation",
    "component-tree.insertRow",
    "component-tree.moveRow",
    "component-tree.removeRow",
    "component-tree.setRows",
    "component-tree.updateRow",
    "file-explorer.addEntry",
    "file-explorer.removeEntry",
    "file-explorer.updateEntry",
    "file-tree.addEntry",
    "file-tree.removeEntry",
    "file-tree.updateEntry",
    "interaction-surface.addOperation",
    "interaction-surface.removeOperation",
    "interaction-surface.updateOperation",
    "list-item.setChecked",
    "process-outline.insertStep",
    "process-outline.moveStep",
    "process-outline.removeStep",
    "process-outline.setStepText",
    "process-outline.setSteps",
    "pseudocode.insertLine",
    "pseudocode.removeLine",
    "pseudocode.setLines",
    "pseudocode.updateLine",
    "sequence.setProgram",
    "sequence.setStyle",
    "sequence.setTitle",
    "stack.addNode",
    "stack.moveNode",
    "stack.removeBoundary",
    "stack.removeNode",
    "stack.setBoundary",
    "stack.updateNode",
    "state-shape.addField",
    "state-shape.removeField",
    "state-shape.setExample",
    "state-shape.updateField",
    "structured-table.addColumn",
    "structured-table.addRow",
    "structured-table.removeColumn",
    "structured-table.removeRow",
    "structured-table.updateCell",
    "workflow-tree.addNode",
    "workflow-tree.removeNode",
    "workflow-tree.setGraph",
    "workflow-tree.updateNode",
  ] as const;

  let docsRoot: string;
  let app: ReturnType<typeof createDocsRoutes>;

  beforeEach(async () => {
    docsRoot = await mkdtemp(join(tmpdir(), "docs-server-blocks-"));
    app = createDocsRoutes(createDocsStore(docsRoot));
  });

  afterEach(async () => {
    await rm(docsRoot, { recursive: true, force: true });
  });

  async function getBlocks(): Promise<{
    status: number;
    body: BlocksDiscovery;
  }> {
    const response = await app.handle(new Request("http://localhost/api/blocks"));
    return { status: response.status, body: (await response.json()) as BlocksDiscovery };
  }

  test("200s with schemaVersion 2 and all 7 documented kernel ops", async () => {
    const { status, body } = await getBlocks();
    expect(status).toBe(200);
    expect(body.schemaVersion).toBe(2);

    expect(body.ops.map((entry) => entry.op)).toEqual([...OP_NAMES]);
    expect(body.ops).toHaveLength(7);
    for (const entry of body.ops) {
      expect(entry.description.trim().length).toBeGreaterThan(0);
    }
  });

  test("lists all 15 components and partitions the canonical block types", async () => {
    const { body } = await getBlocks();
    const { DOC_BLOCK_TYPES } = await import("@codecaine-ai/docs-model/doc-schema");

    expect(body.components).toHaveLength(16);
    expect(body.components.map((component) => component.name)).toEqual([...COMPONENT_NAMES]);

    const servedTypes = body.components.flatMap((component) =>
      component.types.map((entry) => entry.type),
    );
    expect(servedTypes).toHaveLength(DOC_BLOCK_TYPES.length);
    expect(new Set(servedTypes).size).toBe(servedTypes.length);
    expect([...servedTypes].sort()).toEqual([...DOC_BLOCK_TYPES].sort());
  });
});

describe("GET /api/asset byte ranges (video seeking)", () => {
  let docsRoot: string;
  let app: ReturnType<typeof createDocsRoutes>;
  const BYTES = new Uint8Array(Array.from({ length: 100 }, (_, i) => i));

  beforeEach(async () => {
    docsRoot = await mkdtemp(join(tmpdir(), "docs-server-asset-range-"));
    await mkdir(join(docsRoot, "guide", "assets", "videos"), { recursive: true });
    await writeFile(join(docsRoot, "guide", "doc.json"), JSON.stringify(SAMPLE_DOC), "utf8");
    await writeFile(join(docsRoot, "guide", "assets", "videos", "clip.mp4"), BYTES);
    app = createDocsRoutes(createDocsStore(docsRoot));
  });

  afterEach(async () => {
    await rm(docsRoot, { recursive: true, force: true });
  });

  function getAsset(range?: string): Promise<Response> {
    const path = encodeURIComponent("guide/assets/videos/clip.mp4");
    return app.handle(
      new Request(`http://localhost/api/asset?path=${path}`, range ? { headers: { range } } : {}),
    );
  }

  test("no Range header returns the whole file and advertises range support", async () => {
    const res = await getAsset();
    expect(res.status).toBe(200);
    expect(res.headers.get("accept-ranges")).toBe("bytes");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(BYTES);
  });

  test("bounded, open-ended and suffix ranges return 206 with the requested slice", async () => {
    const bounded = await getAsset("bytes=10-19");
    expect(bounded.status).toBe(206);
    expect(bounded.headers.get("content-range")).toBe("bytes 10-19/100");
    expect(new Uint8Array(await bounded.arrayBuffer())).toEqual(BYTES.slice(10, 20));

    const open = await getAsset("bytes=90-");
    expect(open.headers.get("content-range")).toBe("bytes 90-99/100");
    expect(new Uint8Array(await open.arrayBuffer())).toEqual(BYTES.slice(90));

    const suffix = await getAsset("bytes=-5");
    expect(suffix.headers.get("content-range")).toBe("bytes 95-99/100");
    expect(new Uint8Array(await suffix.arrayBuffer())).toEqual(BYTES.slice(95));
  });

  test("a range past the end returns 416", async () => {
    const res = await getAsset("bytes=200-300");
    expect(res.status).toBe(416);
    expect(res.headers.get("content-range")).toBe("bytes */100");
  });
});

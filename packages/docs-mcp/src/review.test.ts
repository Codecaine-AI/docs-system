import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model";
import { GUIDANCE_TOPICS, loadGuidance } from "./guidance";
import { createInteractionService } from "./service";

const fixture: DocDocument = {
  schemaVersion: 1, id: "review", title: "Service Review", root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["body"] },
    body: { id: "body", type: "paragraph", props: {}, children: [], text: [{ insert: "Original documentation." }] },
  },
};
let workspace: string;
let service: ReturnType<typeof createInteractionService>;
let ids: Record<string, string>;
/** The reply without its call_id, which differs on every call. */
const invoke = async (name: string, args: Record<string, unknown> = {}, cwd = workspace) => {
  const { call_id: _, ...data } = (await service.call(cwd, name, args)).structuredContent as Record<string, any>;
  return data;
};
const STYLE_GATE = 'Read the style guide before your first edit: call docs_guidance with task_id and topic "style". Required once per task.';
/** Begin a task and satisfy its read-before-write gate. */
const beginEditing = async (cwd = workspace) => {
  const task = await invoke("docs_begin", {}, cwd);
  expect((await invoke("docs_guidance", { task_id: task.task_id, topic: "style" }, cwd)).ok).toBe(true);
  return task;
};
beforeEach(async () => {
  workspace = await mkdtemp(join(tmpdir(), "codecaine-service-review-"));
  await writeFile(join(workspace, "members.json"), JSON.stringify([{ dir: "alpha" }, { dir: "beta" }]));
  for (const name of ["alpha", "beta"]) {
    await mkdir(join(workspace, name, "docs/page"), { recursive: true });
    await writeFile(join(workspace, name, "docs/page/doc.json"), serializeDocDocument(fixture));
  }
  service = createInteractionService({ managed: true, env: { CODECAINE_DOCS_BUILD: "test" } });
  const found = await invoke("docs_capabilities");
  ids = Object.fromEntries(found.projects.map((project: any) => [project.name, project.id]));
});
afterEach(async () => {
  // The existing store schedules best-effort backlink indexing after successful writes.
  await Bun.sleep(30);
  service.close();
  await rm(workspace, { recursive: true, force: true });
});

test("service requires a live task in the current workspace for every write", async () => {
  const read = await invoke("docs_read", { project: ids.alpha, path: "page" });
  const args = { project: ids.alpha, path: "page", blockId: "body", expected_hash: read.hash, markdown: "Updated documentation." };
  expect((await invoke("docs_write_text", args)).ok).toBe(false);
  const parentTask = await beginEditing();
  const wrongWorkspace = await invoke("docs_write_text", { ...args, task_id: parentTask.task_id }, join(workspace, "alpha"));
  expect(wrongWorkspace.ok).toBe(false);
  expect(wrongWorkspace.detail).toContain("before editing");
  const changed = await invoke("docs_write_text", { ...args, task_id: parentTask.task_id });
  expect(changed.ok).toBe(true);
  expect((await invoke("docs_read", { project: ids.alpha, path: "page" })).markdown).toContain("Updated documentation.");
});

test("a project learned in another workspace remains unavailable to this workspace", async () => {
  const beta = join(workspace, "beta");
  const result = await invoke("docs_read", { project: ids.alpha, path: "page" }, beta);
  expect(result.ok).toBe(false);
  expect(result.detail).toContain("not in this workspace");
  const task = await invoke("docs_begin", {}, beta);
  expect(await invoke("docs_guidance", { task_id: task.task_id }, workspace)).toEqual({ ok: false, detail: "Unknown task for this workspace." });
  expect((await invoke("docs_guidance", { task_id: task.task_id }, beta)).snapshot_id).toBe(task.snapshot_id);
});

test("invalid edits leave their project unchanged without rolling back another project", async () => {
  const task = await beginEditing();
  const alpha = await invoke("docs_read", { project: ids.alpha, path: "page" });
  const beta = await invoke("docs_read", { project: ids.beta, path: "page" });
  const betaFile = join(workspace, "beta/docs/page/doc.json");
  const betaBefore = await readFile(betaFile, "utf8");
  expect((await invoke("docs_write_text", {
    task_id: task.task_id, project: ids.alpha, path: "page", blockId: "body", expected_hash: alpha.hash, markdown: "Alpha update survives.",
  })).ok).toBe(true);
  const invalid = await invoke("docs_apply_ops", {
    task_id: task.task_id, project: ids.beta, path: "page", expected_hash: beta.hash,
    ops: [{ type: "insertBlock", blockId: "invalid", parentId: "root", index: 0, blockType: "heading", props: { level: 99 } }],
  });
  expect(invalid.ok).toBe(false);
  expect(await readFile(betaFile, "utf8")).toBe(betaBefore);
  expect((await invoke("docs_read", { project: ids.alpha, path: "page" })).markdown).toContain("Alpha update survives.");
});

test("UI reads immediately see changes made through the tool authority", async () => {
  const task = await beginEditing();
  const before = await invoke("docs_read", { project: ids.alpha, path: "page" });
  const change = await invoke("docs_write_text", {
    task_id: task.task_id, project: ids.alpha, path: "page", blockId: "body", expected_hash: before.hash, markdown: "Visible to the UI.",
  });
  expect(change.ok).toBe(true);
  const response = await service.uiRequest(ids.alpha!, new Request(`http://localhost/projects/${ids.alpha}/api/bundle?path=page`));
  expect(response.status).toBe(200);
  const body = await response.json() as Record<string, any>;
  expect(body.doc_hash).toBe(change.hash);
  expect(JSON.stringify(body)).toContain("Visible to the UI.");
});

test("focused guidance returns the canonical component chapter from the task snapshot", async () => {
  const task = await invoke("docs_begin");
  const focused = await invoke("docs_guidance", { task_id: task.task_id, component: "state-shape" });
  expect(focused.snapshot_id).toBe(task.snapshot_id);
  expect(focused.component.name).toBe("state-shape");
  expect(focused.reference).toContain("## State Schema");
  expect(focused.reference).toContain("state-shape.setExample");
  expect((await invoke("docs_guidance", { task_id: task.task_id, component: "unknown" })).ok).toBe(false);
});

test("docs_begin returns task state only", async () => {
  expect(await invoke("docs_begin")).toEqual({ ok: true, task_id: expect.any(String), snapshot_id: (await loadGuidance()).snapshotId, topics_read: [] });
});

test("docs_guidance lists topics by default and serves each topic from the task snapshot", async () => {
  const task = await invoke("docs_begin");
  const index = await invoke("docs_guidance", { task_id: task.task_id });
  expect(index.guidance).toBeUndefined();
  expect(index.topics.map((entry: any) => entry.topic)).toEqual([...GUIDANCE_TOPICS]);
  const listed = service.listTools().find(tool => tool.name === "docs_guidance") as any;
  expect(listed.inputSchema.properties.topic.enum).toEqual([...index.topics.map((entry: any) => entry.topic), "standards"]);
  for (const entry of index.topics) {
    const result = await service.call(workspace, "docs_guidance", { task_id: task.task_id, topic: entry.topic });
    const read = result.structuredContent as Record<string, any>;
    expect([entry.topic, read.snapshot_id, read.guidance.length]).toEqual([entry.topic, task.snapshot_id, entry.chars]);
    // Each topic stays small enough for a client to show inline. Only the unsplit text is larger.
    // The required style topic carries three pages (writing style, structure, STE profile), so it gets a wider cap.
    const cap = entry.topic === "style" ? 35_000 : 20_000;
    if (entry.topic !== "all") expect([entry.topic, Buffer.byteLength((result.content[0] as { text: string }).text) < cap]).toEqual([entry.topic, true]);
  }
  expect((await invoke("docs_guidance", { task_id: task.task_id, topic: "style" })).guidance).toContain("<docs_style_guide");
  const all = await invoke("docs_guidance", { topic: "all" });
  const fresh = await loadGuidance();
  expect(all).toMatchObject({ snapshot_id: fresh.snapshotId, guidance: fresh.text, components: fresh.components });
  expect(all.sources).toHaveLength(fresh.sources.length);
  expect((await invoke("docs_guidance", { topic: "standards" })).topics).toEqual(index.topics.filter((entry: any) => entry.topic.startsWith("standards-")));
  expect((await invoke("docs_guidance", { topic: "unknown" })).ok).toBe(false);
  expect((await invoke("docs_guidance", { topic: "style", component: "state-shape" })).ok).toBe(false);
});

test("content writes wait until the task reads the style guide", async () => {
  const task = await invoke("docs_begin");
  const read = await invoke("docs_read", { project: ids.alpha, path: "page" });
  const write = { task_id: task.task_id, project: ids.alpha, path: "page", blockId: "body", expected_hash: read.hash, markdown: "Gated." };
  expect(await invoke("docs_write_text", write)).toEqual({ ok: false, detail: STYLE_GATE });
  await invoke("docs_guidance", { task_id: task.task_id, topic: "components" });
  await invoke("docs_guidance", { topic: "style" });
  expect((await invoke("docs_write_text", write)).detail).toBe(STYLE_GATE);
  expect((await invoke("docs_read", { project: ids.alpha, path: "page" })).hash).toBe(read.hash);
  expect((await invoke("docs_guidance", { task_id: task.task_id, topic: "style" })).ok).toBe(true);
  const saved = await invoke("docs_write_text", write);
  expect(saved.ok).toBe(true);
  // The read is per task. Topic "all" also contains the style guide.
  const next = await invoke("docs_begin");
  const again = { ...write, task_id: next.task_id, expected_hash: saved.hash, markdown: "Second task." };
  expect((await invoke("docs_write_text", again)).detail).toBe(STYLE_GATE);
  await invoke("docs_guidance", { task_id: next.task_id, topic: "all" });
  expect((await invoke("docs_write_text", again)).ok).toBe(true);
});

test("tree, annotation, review, undo, and restore tools skip the style gate", async () => {
  const task = await invoke("docs_begin");
  const minimal = { task_id: task.task_id, project: ids.alpha, path: "page" };
  // An exempt tool reaches its own argument validation. A gated tool is refused before it.
  for (const name of ["docs_create", "docs_move", "docs_set_title", "docs_annotation_write", "docs_proposal_decide", "docs_changeset_decide", "docs_undo", "docs_management_restore"]) {
    expect([name, (await invoke(name, minimal)).issues?.length > 0]).toEqual([name, true]);
  }
  for (const name of ["docs_write_text", "docs_apply_ops", "docs_insert", "docs_proposal_stage", "docs_component_create", "docs_state_shape_add_field", "docs_asset_upload"]) {
    expect([name, (await invoke(name, minimal)).detail]).toEqual([name, STYLE_GATE]);
  }
});

test("each mode of a merged tool keeps the gates of the tool it replaced", async () => {
  const project = ids.alpha;
  const page = await invoke("docs_read", { project, path: "page" });
  const setup = await invoke("docs_begin");
  await invoke("docs_guidance", { task_id: setup.task_id, topic: "style" });
  const uploaded = await invoke("docs_asset_upload", { task_id: setup.task_id, project, path: "page", filename: "note.txt", content_type: "text/plain", base64: Buffer.from("hello").toString("base64") });
  const asset = uploaded.response.path as string;
  // The single-asset read was a read tool: an asset path in docs_assets still needs no task.
  const read = await invoke("docs_assets", { project, path: asset });
  expect(read).toMatchObject({ ok: true, path: asset, size: 5 });
  const modes: [string, Record<string, unknown>][] = [
    ["docs_annotation_write", { path: "page", add: { target: { kind: "block", blockId: "body" }, body: "Note.", author: "test", intent: "note" } }],
    ["docs_annotation_write", { path: "page", reply: { annotation_id: "a1", body: "Done.", author: "test" }, expected_annotations_hash: "h" }],
    ["docs_annotation_write", { path: "page", resolve: { annotation_id: "a1" }, expected_annotations_hash: "h" }],
    ["docs_annotation_write", { path: "page", thread: { annotation_id: "a1", thread: null } }],
    ["docs_proposal_decide", { path: "page", proposal_id: "p1", expected_proposals_hash: "h", decision: "accept" }],
    ["docs_proposal_decide", { path: "page", proposal_id: "p1", expected_proposals_hash: "h", decision: "reject" }],
    ["docs_changeset_decide", { changeset_id: "c1", decision: "accept" }],
    ["docs_changeset_decide", { changeset_id: "c1", decision: "reject" }],
    ["docs_move", { path: "page", expected_hash: page.hash, to: "moved" }],
    ["docs_move", { path: "page", expected_hash: page.hash, name: "renamed" }],
    ["docs_move", { path: asset, expected_hash: read.hash, to: "page/assets/attachments/moved.txt" }],
    ["docs_delete", { path: "page", expected_hash: page.hash }],
    ["docs_delete", { path: asset, expected_hash: read.hash }],
  ];
  // Each replaced write needed a task, and each skipped the style gate: a task that has not read topic style reaches the tool.
  const fresh = await invoke("docs_begin");
  for (const [name, args] of modes) {
    expect([name, args, (await invoke(name, { project, ...args })).detail]).toEqual([name, args, "Call docs_begin in this workspace before editing, then include task_id."]);
    expect([name, args, (await invoke(name, { project, task_id: fresh.task_id, ...args })).detail]).not.toEqual([name, args, STYLE_GATE]);
  }
  // A content write in the same task is still gated.
  expect((await invoke("docs_write_text", { project, task_id: fresh.task_id, path: "page", blockId: "body", expected_hash: page.hash, markdown: "Gated." })).detail).toBe(STYLE_GATE);
});

test("docs_check takes an optional task_id and rejects a task this workspace does not own", async () => {
  const listed = service.listTools().find(tool => tool.name === "docs_check") as any;
  expect(listed.inputSchema.properties.task_id).toBeDefined();
  expect(listed.inputSchema.required).not.toContain("task_id");
  expect(listed.description).toContain("task_id");
  const target = { project: ids.alpha, path: "page" };
  expect(await invoke("docs_check", target)).toMatchObject({ ok: true, hash: expect.any(String) });
  const task = await invoke("docs_begin");
  expect(await invoke("docs_check", { ...target, task_id: task.task_id })).toMatchObject({ ok: true, hash: expect.any(String) });
  const foreign = await invoke("docs_begin", {}, join(workspace, "beta"));
  for (const task_id of ["missing", foreign.task_id]) {
    expect(await invoke("docs_check", { ...target, task_id })).toEqual({ ok: false, detail: "Unknown task for this workspace." });
  }
});

test("isolated daemon authenticates local requests and removes its state on shutdown", async () => {
  const stateDir = join(workspace, "daemon-state");
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "cli.ts"), "daemon"], {
    env: { ...process.env, CODECAINE_DOCS_STATE_DIR: stateDir }, stdout: "ignore", stderr: "ignore",
  });
  try {
    let state: { url: string; token: string; pid: number } | undefined;
    for (let attempt = 0; attempt < 100; attempt++) {
      try { state = JSON.parse(await readFile(join(stateDir, "daemon.json"), "utf8")); break; }
      catch { await Bun.sleep(20); }
    }
    expect(state?.pid).toBe(child.pid);
    if (!state) throw new Error("Isolated test daemon did not start");
    const headers = { authorization: `Bearer ${state.token}` };
    expect((await Bun.fetch(`${state.url}/health`)).status).toBe(401);
    expect((await Bun.fetch(`${state.url}/health`, { headers: { ...headers, origin: "https://example.invalid" } })).status).toBe(403);
    const healthy = await Bun.fetch(`${state.url}/health`, { headers });
    expect(healthy.status).toBe(200);
    expect((await healthy.json() as any).pid).toBe(child.pid);
    const rpc = await Bun.fetch(`${state.url}/rpc`, { method: "POST", headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify({ workspace, name: "docs_capabilities", arguments: {} }) });
    expect((await rpc.json() as any).structuredContent.projects).toHaveLength(2);
    expect((await Bun.fetch(`${state.url}/shutdown`, { method: "POST", headers })).status).toBe(200);
    await child.exited;
    await expect(readFile(join(stateDir, "daemon.json"))).rejects.toThrow();
  } finally {
    if (child.exitCode === null) child.kill();
    await child.exited;
  }
}, 10_000);

test("docs_assets never reads an upload temp, even by its exact path", async () => {
  const temp = "page/assets/images/moved.png.tmp-0f2b6c1e-4d5a-4b7e-9c3d-1a2b3c4d5e6f";
  await mkdir(join(workspace, "alpha/docs/page/assets/images"), { recursive: true });
  await writeFile(join(workspace, "alpha/docs", temp), "partial");
  const read = await invoke("docs_assets", { project: ids.alpha, path: temp, include_content: true });
  expect(read).toMatchObject({ ok: false, status: 404 });
  const listed = await invoke("docs_assets", { project: ids.alpha, path: "page" });
  expect(listed.assets).toEqual([]);
});

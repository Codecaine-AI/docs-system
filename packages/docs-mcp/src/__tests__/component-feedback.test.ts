import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cp, mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model";
import type { SequenceLinter } from "@codecaine-ai/docs-server/component-lints";
import { COMPONENT_MICRO_CARDS } from "../authoring-guide";
import { createDocsTools, type DocsTool, type DocsToolCallContext, type DocsToolContext } from "../tools";
import { createInteractionService } from "../service";

const fixture: DocDocument = {
  schemaVersion: 1, id: "feedback", title: "Feedback", root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["intro", "board", "flow"] },
    intro: { id: "intro", type: "paragraph", props: {}, children: [], text: [{ insert: "This page holds one board and one flow." }] },
    board: { id: "board", type: "canvas", props: { src: "./assets/canvases/board.canvas.json" }, children: [] },
    flow: { id: "flow", type: "sequence", props: { src: "./assets/sequences/flow.sequence.json" }, children: [] },
  },
};
const board = { schemaVersion: 1, id: "board", mode: "diagram", objects: [], connections: [], links: [], annotations: [] };
const flow = {
  version: 1, id: "flow", title: "Flow", style: {},
  participants: [{ id: "client", name: "client", kind: "actor" }, { id: "service", name: "service", kind: "participant" }],
  items: [{ kind: "message", id: "m1", from: "client", to: "service", line: "sync", text: "request" }],
};
const GATEWAY = { id: "gateway", type: "process", text: "Gateway", geometry: { x: 96, y: 96, width: 288, height: 96 } };
/** A box over most of GATEWAY, which the canvas covered-content lint reports. */
const CACHE_ON_GATEWAY = { id: "cache", type: "process", text: "Cache", geometry: { x: 128, y: 96, width: 288, height: 96 } };
/** Two entity cards of a data-model board. */
const RUNS = {
  id: "runs", type: "entity", text: "agent_runs", geometry: { x: 80, y: 80, width: 280, height: 160 },
  rows: [
    { id: "id", name: "id", type: "text", key: "PK" },
    { id: "parent", name: "parent_run_id", type: "text", key: "FK", optional: true },
    { id: "session", name: "pi_session_id", type: "text", key: "FK" },
  ],
};
const SESSIONS = { id: "sessions", type: "entity", text: "pi_agent_sessions", geometry: { x: 640, y: 80, width: 280, height: 80 }, rows: [{ id: "id", name: "id", type: "text", key: "PK" }] };
const PROGRAM = "participant 1 text=client kind=actor\nparticipant 2 text=service\n\nseq\n  1 > 2 text=request\n  2 --> 1 text=response\n";
const task: DocsToolCallContext = { taskId: "task-1" };
/** The sequence package's crossed-columns lint: a message that crosses 2 or more other lifelines. */
const crossedColumns: SequenceLinter = (sequence) => {
  const column = new Map(sequence.participants.map((participant, index) => [participant.id, index]));
  return sequence.items.flatMap((item) => item.kind === "message" && Math.abs(column.get(item.from)! - column.get(item.to)!) > 2
    ? [{ rule: "crossed-columns", severity: "info" as const, message: `"${item.text}" crosses 2 other columns.`, target: item.id }] : []);
};
const CROSSING_PROGRAM = "participant 1 text=client\nparticipant 2 text=gateway\nparticipant 3 text=cache\nparticipant 4 text=service\n\nseq\n  1 > 4 text=request\n  4 --> 1 text=response\n";
let temp: string;
let tools: DocsTool[];
let context: DocsToolContext;
async function call(name: string, args: Record<string, unknown>, ctx?: DocsToolCallContext) {
  const tool = tools.find((entry) => entry.name === name)!;
  return (await tool.execute({ project: "a", path: "page", ...args }, ctx)).structuredContent as Record<string, any>;
}
async function hashes(blockId: string) {
  const read = await call("docs_component_read", { blockId });
  expect(read.ok).toBe(true);
  return { blockId, expected_hash: read.doc_hash, expected_component_hash: read.hash };
}

beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), "docs-mcp-components-"));
  await mkdir(join(temp, "page/assets/canvases"), { recursive: true });
  await mkdir(join(temp, "page/assets/sequences"), { recursive: true });
  await writeFile(join(temp, "page/doc.json"), serializeDocDocument(fixture));
  await writeFile(join(temp, "page/assets/canvases/board.canvas.json"), JSON.stringify(board));
  await writeFile(join(temp, "page/assets/sequences/flow.sequence.json"), JSON.stringify(flow));
  const pinned = new Map<string, unknown>();
  const store = <T>() => ({ get: (taskId: string, key: string) => pinned.get(`${taskId}|${key}`) as T | undefined, set: (taskId: string, key: string, value: T) => { pinned.set(`${taskId}|${key}`, value); } });
  context = { resolveProject: async (id) => ({ id, docsRoot: temp }), taskBaselines: store(), taskCanvasBaselines: store() };
  tools = createDocsTools(context);
});
afterEach(async () => {
  // The store indexes backlinks best-effort after each write.
  await Bun.sleep(30);
  await rm(temp, { recursive: true, force: true });
});

describe("root bundle selectors", () => {
  test("docs_read selects the same root page with an empty or explicit path", async () => {
    await writeFile(join(temp, "doc.json"), serializeDocDocument({ ...fixture, id: "root-page" }));
    const explicit = await call("docs_read", { path: "doc.json" });
    expect(explicit).toMatchObject({ ok: true, doc: { id: "root-page" }, hash: expect.any(String) });
    expect(await call("docs_read", { path: "" })).toMatchObject({
      ok: true, doc: { id: "root-page" }, expected_hash: explicit.hash,
    });
  });

  test.each([
    { path: "", component: "canvas", blockId: "board", document: board },
    { path: "doc.json", component: "canvas", blockId: "board", document: board },
    { path: "", component: "sequence", blockId: "flow", document: flow },
    { path: "doc.json", component: "sequence", blockId: "flow", document: flow },
  ])("creates the $component sidecar for root path '$path'", async ({ path, component, blockId, document }) => {
    await writeFile(join(temp, "doc.json"), serializeDocDocument(fixture));
    const src = fixture.blocks[blockId]!.props.src;
    const { hash } = await call("docs_read", { path: "doc.json" });
    const created = await call("docs_component_create", { path, expected_hash: hash, component, src, document }, task);
    expect(created).toMatchObject({ ok: true, src });
    const saved = await call("docs_component_read", { path: "doc.json", blockId });
    expect(saved).toMatchObject({
      ok: true, type: component, doc_hash: hash, [component]: { id: document.id },
    });
  });
});

describe("component feedback", () => {
  test("the Canvas card example saves a decision with a diamond shape", async () => {
    const example = COMPONENT_MICRO_CARDS.canvas.match(/<decision>(.+?)<\/decision>/)?.[1];
    if (!example) throw new Error("Missing decision example on the Canvas card");
    const object = { id: "check", text: "Open?", geometry: GATEWAY.geometry, ...JSON.parse(example) };
    const added = await call("docs_canvas_add_object", { ...await hashes("board"), params: { object } }, task);
    expect(added.ok).toBe(true);
    const read = await call("docs_component_read", { blockId: "board" });
    expect(read.canvas.objects[0]).toMatchObject({ type: "decision", style: { shape: "diamond" } });
  });

  test("a sequence program edit returns the compact envelope and saves the program", async () => {
    const saved = await call("docs_sequence_set_program", { ...await hashes("flow"), params: { program: PROGRAM } }, task);
    expect(saved.ok).toBe(true);
    expect(saved.hash).toBeString();
    expect(saved.patch_id).toBeString();
    expect("issues" in saved).toBe(false);
    expect("component_findings" in saved).toBe(false);
    expect("svg_path" in saved).toBe(false);
    expect("program" in saved).toBe(false);
    expect("next" in saved).toBe(false);
    // setProgram keeps the title the program left out.
    const read = await call("docs_component_read", { blockId: "flow" });
    expect(read.sequence.title).toBe("Flow");
    expect(read.sequence.items).toHaveLength(2);
  });

  test("a sequence edit carries the diagram as PNG image content that names no server file", async () => {
    const tool = tools.find((entry) => entry.name === "docs_sequence_set_program")!;
    const result = await tool.execute({ project: "a", path: "page", ...await hashes("flow"), params: { program: PROGRAM } }, task);
    expect(result.content[1]).toEqual({ type: "text", text: "block: flow" });
    const images = result.content.filter((item) => item.type === "image");
    expect(images).toHaveLength(1);
    const image = images[0] as { data: string; mimeType: string };
    expect(image.mimeType).toBe("image/png");
    const png = Buffer.from(image.data, "base64");
    // The PNG signature, then the IHDR width and height.
    expect([...png.subarray(1, 4)].map((byte) => String.fromCharCode(byte)).join("")).toBe("PNG");
    const [width, height] = [png.readUInt32BE(16), png.readUInt32BE(20)];
    expect(Math.max(width, height)).toBeLessThanOrEqual(1568);
    // The bytes travel only as image content, never inside the JSON text.
    expect(result.content[0]!.type === "text" && result.content[0]!.text.includes(image.data)).toBe(false);
  });

  test("a sequence program the sequence diagnostics flag is refused with its findings, and a flagged sidecar shows in docs_check", async () => {
    const refused = await call("docs_sequence_set_program", { ...await hashes("flow"), params: { program: "participant 1 text=client\n\nseq\n  1 > 3 text=request\n" } }, task);
    expect(refused.ok).toBe(false);
    expect(JSON.parse(await readFile(join(temp, "page/assets/sequences/flow.sequence.json"), "utf8"))).toEqual(flow);

    // The same defect seeded in the sidecar: a message to a participant the program never declared.
    const seeded = { ...flow, items: [{ ...flow.items[0], to: "ghost" }] };
    await writeFile(join(temp, "page/assets/sequences/flow.sequence.json"), JSON.stringify(seeded));
    const checked = await call("docs_check", {});
    expect(checked.ok).toBe(false);
    expect(checked.issues).toContainEqual({
      check: "sequence.unreadable",
      block: "flow",
      problem: expect.stringContaining('unknown participant id "ghost"'),
    });
  });

  test("a sequence lint finding is advisory in docs_check, and never blocks either", async () => {
    tools = createDocsTools({ ...context, sequenceLinter: crossedColumns });
    const saved = await call("docs_sequence_set_program", { ...await hashes("flow"), params: { program: CROSSING_PROGRAM } }, task);
    expect(saved.ok).toBe(true);
    expect("issues" in saved).toBe(false);
    // The write applied: the sidecar holds the four participants.
    const sidecar = JSON.parse(await readFile(join(temp, "page/assets/sequences/flow.sequence.json"), "utf8"));
    expect(sidecar.participants).toHaveLength(4);

    const checked = await call("docs_check", {}, task);
    expect(checked.ok).toBe(true);
    expect("issues" in checked).toBe(false);
    expect(checked.advisory).toContainEqual({
      check: "crossed-columns",
      block: "flow",
      problem: expect.stringContaining('"request" crosses 2 other columns.'),
    });
  });

  test("creating a sequence sidecar the lints flag saves it, and docs_check still passes", async () => {
    tools = createDocsTools({ ...context, sequenceLinter: crossedColumns });
    const participants = ["client", "gateway", "cache", "service"].map((name) => ({ id: name, name, kind: "participant" }));
    const document = { version: 1, id: "wide", title: "Wide", style: {}, participants,
      items: [{ kind: "message", id: "m1", from: "client", to: "service", line: "sync", text: "request" }] };
    const read = await call("docs_read", {});
    const created = await call("docs_component_create", { expected_hash: read.hash, component: "sequence", src: "./assets/sequences/wide.sequence.json", document }, task);
    expect(created.ok).toBe(true);
    expect("issues" in created).toBe(false);
    expect(JSON.parse(await readFile(join(temp, "page/assets/sequences/wide.sequence.json"), "utf8")).participants).toHaveLength(4);
    expect((await call("docs_check", {}, task)).ok).toBe(true);
  });

  test("without lintSequence in the sequence package, a sequence edit and docs_check carry no lint findings and no error", async () => {
    tools = createDocsTools({ ...context, sequenceLinter: null });
    const saved = await call("docs_sequence_set_program", { ...await hashes("flow"), params: { program: CROSSING_PROGRAM } }, task);
    expect(saved.ok).toBe(true);
    expect("issues" in saved).toBe(false);
    const checked = await call("docs_check", {}, task);
    expect(checked.ok).toBe(true);
    expect("issues" in checked).toBe(false);
    expect("advisory" in checked).toBe(false);
  });

  test("a canvas edit that puts a box on another box reports it on the edit and in docs_check for the task", async () => {
    const first = await call("docs_canvas_add_object", { ...await hashes("board"), params: { object: GATEWAY } }, task);
    expect(first.ok).toBe(true);
    expect("issues" in first).toBe(false);
    const edited = await call("docs_canvas_add_object", { ...await hashes("board"), params: { object: CACHE_ON_GATEWAY } }, task);
    expect(edited.ok).toBe(false);
    expect(edited.issues).toContainEqual(expect.objectContaining({ check: "covered-content", block: "board" }));

    const checked = await call("docs_check", {}, task);
    expect(checked.ok).toBe(false);
    expect(checked.issues).toContainEqual(expect.objectContaining({ check: "covered-content", block: "board" }));

    // Moving the box clear of the other one clears the finding.
    const moved = await call("docs_canvas_update_object", { ...await hashes("board"), params: { objectId: "cache", patch: { geometry: { x: 480, y: 96, width: 288, height: 96 } } } }, task);
    expect(moved.ok).toBe(true);
    expect("issues" in moved).toBe(false);
    expect((await call("docs_check", {}, task)).ok).toBe(true);
  });

  test("on a data-model board, an edit returns the PNG and blocks only on a wire end with no row, and docs_check lists the warnings as advisory", async () => {
    await writeFile(join(temp, "page/assets/canvases/board.canvas.json"), JSON.stringify({ ...board, family: "data-model", objects: [RUNS, SESSIONS] }));
    const edit = async (name: string, params: Record<string, unknown>) => {
      const tool = tools.find((entry) => entry.name === name)!;
      return tool.execute({ project: "a", path: "page", ...await hashes("board"), params }, task);
    };

    // A row-to-row self-loop with a cardinality at each end is a clean edit, drawn in the returned PNG.
    const loop = await edit("docs_canvas_add_connection", {
      connection: { id: "runs-parent", from: { objectId: "runs", rowId: "parent" }, to: { objectId: "runs", rowId: "id" }, cardinality: { from: "0..*", to: "0..1" } },
    });
    expect(loop.structuredContent).toMatchObject({ ok: true });
    expect("issues" in (loop.structuredContent as object)).toBe(false);
    expect(loop.content).toContainEqual({ type: "text", text: "block: board" });
    const image = loop.content.find((item) => item.type === "image") as { data: string; mimeType: string };
    expect(image.mimeType).toBe("image/png");
    expect(Buffer.from(image.data, "base64").subarray(1, 4).toString("latin1")).toBe("PNG");

    // A relation with no cardinality is a warning: the edit is clean, and docs_check passes with the advice.
    const bare = await edit("docs_canvas_add_connection", {
      connection: { id: "runs-session", from: { objectId: "runs", rowId: "session" }, to: { objectId: "sessions", rowId: "id" } },
    });
    expect(bare.structuredContent).toMatchObject({ ok: true });
    expect("issues" in (bare.structuredContent as object)).toBe(false);
    const advised = await call("docs_check", {}, task);
    expect(advised.ok).toBe(true);
    expect(advised.advisory).toContainEqual({
      check: "cardinality-end", block: "board", problem: "relation runs-session (runs→sessions) has no cardinality at either end",
    });

    // A wire end on a row the card does not have is an error: the edit saves, reports it, and docs_check fails.
    const dangling = await call("docs_canvas_update_connection", {
      ...await hashes("board"), params: { connectionId: "runs-session", patch: { from: { objectId: "runs", rowId: "gone" }, cardinality: { from: "0..*", to: "1" } } },
    }, task);
    expect(dangling.ok).toBe(false);
    expect(dangling.issues).toEqual([{ check: "dangling-row", block: "board", problem: "wire runs-session from end names row gone: entity runs has no row gone" }]);
    const failed = await call("docs_check", {}, task);
    expect(failed.ok).toBe(false);
    expect(failed.issues).toEqual(dangling.issues);

    // A patch that names a wire the board does not have is refused, and nothing saves.
    const before = await readFile(join(temp, "page/assets/canvases/board.canvas.json"), "utf8");
    const refused = await call("docs_canvas_update_connection", { ...await hashes("board"), params: { connectionId: "no-such-wire", patch: { label: "owns" } } }, task);
    expect(refused).toMatchObject({ ok: false, status: 400, detail: expect.stringContaining("no-such-wire") });
    expect(await readFile(join(temp, "page/assets/canvases/board.canvas.json"), "utf8")).toBe(before);
  });

  test("without a task, docs_check reports a board's overlap and blocks on it", async () => {
    await writeFile(join(temp, "page/assets/canvases/board.canvas.json"), JSON.stringify({ ...board, objects: [GATEWAY, CACHE_ON_GATEWAY] }));
    const checked = await call("docs_check", {});
    expect(checked.ok).toBe(false);
    expect(checked.issues).toContainEqual(expect.objectContaining({ check: "covered-content", block: "board" }));
  });

  test("under a task, a board's pre-existing finding is advisory and blocks docs_check only once the task touches the board", async () => {
    const object = { ...GATEWAY, id: "other", geometry: { x: 96, y: 480, width: 288, height: 96 } };
    await writeFile(join(temp, "page/assets/canvases/board.canvas.json"), JSON.stringify({ ...board, objects: [GATEWAY, CACHE_ON_GATEWAY] }));
    const read = await call("docs_read", {});
    const prose = await call("docs_write_text", { blockId: "intro", expected_hash: read.hash, markdown: "This page holds a board and a flow." }, task);
    expect(prose.ok).toBe(true);

    const untouched = await call("docs_check", {}, task);
    expect(untouched.ok).toBe(true);
    expect("issues" in untouched).toBe(false);
    expect(untouched.advisory).toContainEqual(expect.objectContaining({ check: "covered-content", block: "board" }));

    // A refused edit leaves the board untouched.
    const stale = await call("docs_canvas_add_object", { ...await hashes("board"), expected_component_hash: "stale", params: { object } }, task);
    expect(stale.ok).toBe(false);
    expect((await call("docs_check", {}, task)).ok).toBe(true);

    // An unreadable block fails the check although the task never touched it.
    await rm(join(temp, "page/assets/sequences/flow.sequence.json"));
    const missing = await call("docs_check", {}, task);
    expect(missing.ok).toBe(false);
    expect(missing.issues).toContainEqual(expect.objectContaining({ block: "flow" }));
    await writeFile(join(temp, "page/assets/sequences/flow.sequence.json"), JSON.stringify(flow));

    const touchedEdit = await call("docs_canvas_add_object", { ...await hashes("board"), params: { object } }, task);
    expect(touchedEdit.ok).toBe(false);
    const touched = await call("docs_check", {}, task);
    expect(touched.ok).toBe(false);
    expect(touched.issues).toContainEqual(expect.objectContaining({ check: "covered-content", block: "board" }));
  });

  test("through the service, a task's canvas edit requires docs_begin and marks the board touched in docs_check", async () => {
    const workspace = join(temp, "workspace");
    await mkdir(join(workspace, "alpha/docs"), { recursive: true });
    await writeFile(join(workspace, "members.json"), JSON.stringify([{ dir: "alpha" }]));
    await cp(join(temp, "page"), join(workspace, "alpha/docs/page"), { recursive: true });
    const service = createInteractionService({ judgmentEngine: null });
    try {
      const invoke = async (name: string, args: Record<string, unknown> = {}) =>
        (await service.call(workspace, name, args)).structuredContent as Record<string, any>;
      const project = (await invoke("docs_capabilities")).projects[0].id;
      const read = await invoke("docs_component_read", { project, path: "page", blockId: "board" });
      const baseArgs = { project, path: "page", blockId: "board", expected_hash: read.doc_hash, expected_component_hash: read.hash, params: { object: GATEWAY } };
      expect((await invoke("docs_canvas_add_object", baseArgs)).detail).toContain("docs_begin");
      const { task_id } = await invoke("docs_begin");
      expect((await invoke("docs_canvas_add_object", { task_id, ...baseArgs })).ok).toBe(true);
      expect((await invoke("docs_check", { project, path: "page", task_id })).ok).toBe(true);
      expect((await invoke("docs_check", { project, path: "page" })).ok).toBe(true);
    } finally { service.close(); }
  });
});

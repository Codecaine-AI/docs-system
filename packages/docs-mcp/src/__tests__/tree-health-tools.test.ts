import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model";
import { createDocsTools, type DocsTool, type DocsToolCallContext } from "../tools";

const page = (id: string): DocDocument => ({
  schemaVersion: 1, id, title: "Page", root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p"] },
    p: { id: "p", type: "paragraph", props: {}, children: [], text: [{ insert: "This page describes one part of the guide." }] },
  },
});
let temp: string;
let tools: DocsTool[];
const pinned = new Map<string, DocDocument | null>();
const task: DocsToolCallContext = { taskId: "task-1" };
async function call(name: string, args: Record<string, unknown>, ctx?: DocsToolCallContext) {
  const tool = tools.find((entry) => entry.name === name)!;
  return (await tool.execute({ project: "a", ...args }, ctx)).structuredContent as Record<string, any>;
}
async function putDoc(path: string) {
  await mkdir(join(temp, path), { recursive: true });
  await writeFile(join(temp, path, "doc.json"), serializeDocDocument(page(path.replaceAll("/", "-"))));
}
const rulesOf = (report: { findings: { ruleId: string }[] }) => report.findings.map((finding) => finding.ruleId);
beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), "docs-mcp-tree-health-"));
  pinned.clear();
  // A folder with 9 numbered pages: full but within the cap.
  for (let i = 1; i <= 9; i++) await putDoc(`10-guide/${i}0-part`);
  tools = createDocsTools({
    resolveProject: async (id) => ({ id, docsRoot: temp }),
    taskBaselines: { get: (taskId, key) => pinned.get(`${taskId}|${key}`), set: (taskId, key, doc) => { pinned.set(`${taskId}|${key}`, doc); } },
  });
});
afterEach(async () => {
  // The store indexes backlinks best-effort after each write.
  await Bun.sleep(30);
  await rm(temp, { recursive: true, force: true });
});

describe("tree_health on Docs tools", () => {
  test("docs_tree reports tree_health with the tree", async () => {
    const clean = await call("docs_tree", {});
    expect(clean.tree_health).toEqual({ ok: true, findings: [] });
    await putDoc("10-guide/95-extra");
    expect(rulesOf((await call("docs_tree", {})).tree_health)).toEqual(["tree.sibling-cap"]);
  });

  test("a short parent warns on docs_tree and docs_check until it has its own answer", async () => {
    const path = "20-overview";
    await putDoc(path);
    await putDoc(path + "/10-detail");
    expect(rulesOf((await call("docs_tree", {})).tree_health)).toEqual(["tree.single-child"]);
    const checked = await call("docs_check", { path }, task);
    expect(checked.ok).toBe(true);
    expect(checked.advisory).toContainEqual({ check: "tree.single-child", block: path, problem: expect.any(String) });
    const overview = page("overview");
    overview.blocks.p!.text = [{ insert: "The guide describes this part in five clear steps. ".repeat(10) }];
    await writeFile(join(temp, path, "doc.json"), serializeDocDocument(overview));
    expect(rulesOf((await call("docs_tree", {})).tree_health)).toEqual([]);
  });

  test("docs_check reports level five below a Knowledge docs root as advisory", async () => {
    const parent = "areas/demo/codebases/widget/docs/10-a/20-b/30-c/40-d";
    const path = parent + "/50-detail";
    const created = await call("docs_create", { path, title: "Detail", expected_absent: true }, task);
    expect(created.ok).toBe(true);
    const inserted = await call("docs_insert", { path, expected_hash: created.hash, parentId: "root", index: 0, type: "paragraph", markdown: "Use the smaller bracket." }, task);
    expect(inserted.ok).toBe(true);
    const checked = await call("docs_check", { path }, task);
    expect(checked.ok).toBe(true);
    expect(checked.advisory).toContainEqual({ check: "tree.max-depth", block: parent, problem: expect.stringContaining("depth 5") });
  });

  test("a task that creates a tenth sibling is told on create and fails docs_check with issues", async () => {
    const createdResult = await tools.find((entry) => entry.name === "docs_create")!.execute({ project: "a", path: "10-guide/95-extra", title: "Extra", expected_absent: true }, task);
    const created = createdResult.structuredContent as Record<string, any>;
    expect(createdResult.isError).toBeUndefined();
    expect(created.ok).toBe(false);
    expect(created.issues).toContainEqual({ check: "tree.sibling-cap", block: "10-guide", problem: expect.any(String) });

    const checked = await call("docs_check", { path: "10-guide/95-extra" }, task);
    expect(checked.ok).toBe(false);
    expect(checked.issues).toContainEqual({ check: "tree.sibling-cap", block: "10-guide", problem: expect.any(String) });
  });

  test("editing a page in an already crowded folder keeps docs_check ok with advisory issues", async () => {
    await putDoc("10-guide/95-extra");
    const read = await call("docs_read", { path: "10-guide/10-part" });
    const saved = await call("docs_write_text", { path: "10-guide/10-part", blockId: "p", expected_hash: read.hash, markdown: "This page describes the first part of the guide." }, task);
    expect(saved.ok).toBe(true);
    const checked = await call("docs_check", { path: "10-guide/10-part" }, task);
    expect(checked.ok).toBe(true);
    expect(checked.issues).toBeUndefined();
    expect(checked.advisory).toContainEqual({ check: "tree.sibling-cap", block: "10-guide", problem: expect.any(String) });
  });

  test("an applied docs_move that groups siblings clears tree_health", async () => {
    await putDoc("10-guide/95-extra");
    await putDoc("10-guide/90-part/10-a");
    const args = { path: "10-guide/95-extra", to: "10-guide/90-part/20-extra", expected_hash: (await call("docs_read", { path: "10-guide/95-extra" })).hash };
    const preview = await call("docs_move", args);
    expect(preview.ok).toBe(true);
    expect("tree_health" in preview).toBe(false);
    const moved = await call("docs_move", { ...args, preview: false, expected_tree_hash: preview.tree_hash });
    expect(moved.ok).toBe(true);
    expect(moved.issues).toBeUndefined();
    expect((await call("docs_tree", {})).tree_health).toEqual({ ok: true, findings: [] });
  });
});

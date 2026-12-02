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

  test("a task that creates a tenth sibling is told on create and fails docs_check on tree_gate", async () => {
    const created = await call("docs_create", { path: "10-guide/95-extra", title: "Extra", expected_absent: true }, task);
    expect(created.ok).toBe(true);
    expect(created.tree_health.ok).toBe(false);
    expect(created.tree_health.findings[0]).toMatchObject({ ruleId: "tree.sibling-cap", path: "10-guide", count: 10, cap: 9 });
    expect(created.next).toContain("Resolve tree_health findings");

    const checked = await call("docs_check", { path: "10-guide/95-extra" }, task);
    expect(checked.ok).toBe(false);
    expect(checked.tree_gate).toEqual([expect.objectContaining({ ruleId: "tree.sibling-cap", path: "10-guide", introduced: true })]);
  });

  test("editing a page in an already crowded folder keeps docs_check ok with advisory tree_health", async () => {
    await putDoc("10-guide/95-extra");
    const read = await call("docs_read", { path: "10-guide/10-part" });
    const saved = await call("docs_write_text", { path: "10-guide/10-part", blockId: "p", expected_hash: read.hash, markdown: "This page describes the first part of the guide." }, task);
    expect(saved.ok).toBe(true);
    const checked = await call("docs_check", { path: "10-guide/10-part" }, task);
    expect(checked.ok).toBe(true);
    expect(rulesOf(checked.tree_health)).toEqual(["tree.sibling-cap"]);
    expect("tree_gate" in checked).toBe(false);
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
    expect(moved.tree_health).toEqual({ ok: true, findings: [] });
  });
});

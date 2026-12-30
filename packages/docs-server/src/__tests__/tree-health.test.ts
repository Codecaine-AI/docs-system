import { join } from "node:path";

import { describe, expect, test } from "bun:test";

import type { DocDocument } from "@codecaine-ai/docs-model";
import { walkDocsDir, type DocsTreeNode } from "../docs-tree";
import { checkTreeHealth, checkTreeHealthWithPages, parentBundlePath, treeHealthForPaths } from "../tree-health";

/** A tree from nested bundle paths, shaped like walkDocsDir's output. */
function treeOf(paths: string[]): DocsTreeNode[] {
  const root: DocsTreeNode[] = [];
  for (const path of paths) {
    let level = root;
    const segments = path.split("/");
    segments.forEach((name, i) => {
      const nodePath = segments.slice(0, i + 1).join("/");
      let node = level.find((entry) => entry.name === name);
      if (!node) {
        node = { name, path: nodePath, kind: "bundle" };
        level.push(node);
      }
      if (i < segments.length - 1) level = node.children ??= [];
    });
  }
  return root;
}

const rules = (tree: DocsTreeNode[]) => checkTreeHealth(tree).findings.map((finding) => `${finding.ruleId} ${finding.path}`);
const tens = (parent: string, count: number) => Array.from({ length: count }, (_, i) => `${parent}/${String((i + 1) * 10).padStart(2, "0")}-p${i}`);

describe("tree health", () => {
  test("a clean tens folder and a mid-gap insert under the cap pass", () => {
    expect(checkTreeHealth(treeOf(tens("10-a", 5)))).toEqual({ ok: true, findings: [] });
    expect(rules(treeOf([...tens("10-a", 5), "10-a/15-insert", "10-a/25-insert"]))).toEqual([]);
  });

  test("a tenth numbered sibling breaks the cap, including three-digit overflow", () => {
    const report = checkTreeHealth(treeOf(tens("10-a", 9).concat("10-a/95-extra")));
    expect(report.ok).toBe(false);
    expect(report.findings).toEqual([expect.objectContaining({ ruleId: "tree.sibling-cap", path: "10-a", count: 10, cap: 9 })]);
    expect(rules(treeOf(tens("10-a", 9).concat("10-a/100-overflow")))).toEqual(["tree.sibling-cap 10-a"]);
  });

  test("consecutive one-step prefixes are dense, the reserved 98 and 99 pair is not", () => {
    expect(rules(treeOf(["10-a/10-x", "10-a/11-y", "10-a/12-z"]))).toEqual(["tree.dense-numbering 10-a"]);
    expect(rules(treeOf(["10-a/10-x", "10-a/20-y", "10-a/98-z", "10-a/99-w"]))).toEqual([]);
  });

  test("one child alone is fine, a chain of single children warns", () => {
    expect(rules(treeOf(["10-a/10-only"]))).toEqual([]);
    expect(rules(treeOf(["10-a/10-only/10-detail"]))).toEqual(["tree.single-child 10-a"]);
    expect(rules(treeOf(["sessions/ses_1/10-align"]))).toEqual([]);
  });

  test("only a short, visual-free parent in scope looks like an index", async () => {
    const tree = treeOf(["10-guide/10-details", "20-guide/10-details"]);
    const doc: DocDocument = {
      schemaVersion: 1, id: "guide", title: "Overview", root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["p", "links"] },
        p: { id: "p", type: "list-item", props: {}, children: [], text: [{ insert: "word ".repeat(79) }] },
        links: { id: "links", type: "paragraph", props: {}, children: [], text: [{ insert: "See the details", attributes: { link: "https://example.org" } }] },
        detached: { id: "detached", type: "chart", props: {}, children: [] },
      },
    };
    const check = () => checkTreeHealthWithPages(tree, async (path) => {
      expect(path).toBe("10-guide");
      return doc;
    }, ["10-guide"]);
    expect((await check()).findings).toEqual([expect.objectContaining({ ruleId: "tree.single-child", severity: "warning", path: "10-guide" })]);
    doc.blocks.p!.text!.push({ insert: "more" });
    expect((await check()).findings).toEqual([]);
    doc.blocks.p!.text = [];
    doc.blocks.root!.children.push("detached");
    expect((await check()).findings).toEqual([]);
    expect((await checkTreeHealthWithPages(tree, async () => undefined)).findings).toEqual([]);
  });

  test("Knowledge prefixes do not count toward the four levels below docs", () => {
    const root = "areas/demo/codebases/widget/docs";
    const parent = root + "/10-a/20-b/30-c/40-d";
    const findings = checkTreeHealth(treeOf([parent + "/50-e"])).findings.filter((f) => f.ruleId === "tree.max-depth");
    expect(findings).toEqual([expect.objectContaining({ path: parent, severity: "warning", count: 5, cap: 4 })]);
  });

  test("children deeper than four numbered levels break max depth", () => {
    const deep = tens("10-a/10-b/10-c/10-d", 2);
    expect(rules(treeOf(deep))).toContain("tree.max-depth 10-a/10-b/10-c/10-d");
    expect(checkTreeHealth(treeOf(deep)).findings.find((f) => f.ruleId === "tree.max-depth")).toMatchObject({ count: 5, cap: 4 });
    expect(rules(treeOf(tens("10-a/10-b/10-c", 2)))).not.toContain("tree.max-depth 10-a/10-b/10-c");
  });

  test("unnumbered, dated, and mixed host-managed folders are skipped", () => {
    const crowded = Array.from({ length: 12 }, (_, i) => `areas/area-${i}`);
    const dated = Array.from({ length: 12 }, (_, i) => `logs/2026-01-${String(i + 1).padStart(2, "0")}-entry`);
    expect(rules(treeOf([...crowded, ...dated, "projects/10-x", "projects/plain", "projects/11-y", "projects/12-z"]))).toEqual([]);
  });

  test("treeHealthForPaths keeps only the requested folders", () => {
    const tree = treeOf([...tens("10-a", 9), "10-a/95-extra", "20-b/10-only/10-detail"]);
    expect(treeHealthForPaths(tree, ["20-b"]).findings.map((f) => f.ruleId)).toEqual(["tree.single-child"]);
    expect(treeHealthForPaths(tree, [parentBundlePath("10-a/10-p0")]).findings.map((f) => f.ruleId)).toEqual(["tree.sibling-cap"]);
    expect(treeHealthForPaths(tree, [""])).toEqual({ ok: true, findings: [] });
    expect(parentBundlePath("10-foo")).toBe("");
  });

  test("this repo's docs tree has no tree health findings", async () => {
    const tree = await walkDocsDir(join(import.meta.dir, "../../../../docs"));
    const found = rules(tree);
    expect(found).toEqual([]);
  });
});

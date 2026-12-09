import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { COMPONENT_MICRO_CARDS, CORE_RULE_REGISTRY, GATED_CP4_RULE_IDS } from "../authoring-guide";
import { createInteractionService } from "../service";

type Issue = { check: string; block?: string; message?: string };

const node = (id: string, lane: string, parents: string[], title: string, points: string[] = []) =>
  ({ id, lane, parents, status: "done", title, points });

describe("Workflow Tree gate and card", () => {
  test("the card names every workflow-tree rule, and only the gate rules block", () => {
    const rules = CORE_RULE_REGISTRY.filter((rule) => rule.card === "workflow-tree");
    for (const rule of rules) expect(COMPONENT_MICRO_CARDS["workflow-tree"]).toContain(rule.id);
    expect(rules.filter((rule) => GATED_CP4_RULE_IDS.has(rule.id)).map((rule) => rule.id)).toEqual([
      "workflow-tree.title-case",
      "workflow-tree.title-length",
      "workflow-tree.title-plain",
      "workflow-tree.point-count",
    ]);
  });

  test("gates title case and length, keeps point case advisory, pushes <workflow_tree_card> once, and repairs through the typed tools", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-workflow-tree-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "TreeDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "TreeDemo",
        root: "root",
        blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
      }),
    );

    const service = createInteractionService({
      watchFs: false,
      judgmentEngine: null,
      managed: true,
      env: { CODECAINE_DOCS_BUILD: "test" },
    });

    try {
      const caps = await service.call(workspace, "docs_capabilities", {});
      const project = (caps.structuredContent?.projects as Array<{ id: string }>)[0]!.id;
      const begin = await service.call(workspace, "docs_begin", {});
      const task_id = String(begin.structuredContent!.task_id);
      const page = { project, path: "10-tree", task_id };

      const created = await service.call(workspace, "docs_create", { ...page, title: "Tree Gate", expected_absent: true });
      let hash = String(created.structuredContent!.hash);
      const intro = await service.call(workspace, "docs_insert", {
        ...page, expected_hash: hash, parentId: "root", index: 0, type: "paragraph",
        markdown: "This page tests the workflow tree gates.",
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      const lanes = [{ id: "main", label: "Main" }, { id: "alt", label: "Variant B" }];
      const badInsert = await service.call(workspace, "docs_insert", {
        ...page, expected_hash: hash, parentId: "root", index: 1, type: "workflow-tree",
        props: {
          lanes,
          nodes: [
            node("fork", "main", [], "fork into two directions"),
            node("alt", "alt", ["fork"], "Variant B Tries Dense Rows Across Every Single Panel Today", ["rows shrink to 28 pixels"]),
            node("merge", "main", ["fork", "alt"], "Merge Keeps Dense Rows"),
          ],
        },
      });
      expect(badInsert.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(badInsert.structuredContent)).toBe(true);
      expect(badInsert.structuredContent?.ok).toBe(false);
      const issues = badInsert.structuredContent?.issues as Issue[];
      const checks = issues.map((issue) => issue.check);
      expect(checks).toContain("workflow-tree.title-case");
      expect(checks).toContain("workflow-tree.title-length");
      expect(checks).not.toContain("workflow-tree.point-title-case");
      const caseIssue = issues.find((issue) => issue.check === "workflow-tree.title-case")!;
      expect(JSON.stringify(caseIssue)).toContain("fork");
      const cardText = (result: typeof badInsert) =>
        result.content.filter((c) => c.type === "text" && c.text.includes("<workflow_tree_card>")).length;
      expect(cardText(badInsert)).toBe(1);
      const blockId = String(badInsert.structuredContent!.blockId);
      hash = String(badInsert.structuredContent!.hash);

      // A second workflow-tree in the same task does not push the card again.
      const second = await service.call(workspace, "docs_insert", {
        ...page, expected_hash: hash, parentId: "root", index: 2, type: "workflow-tree",
        props: { lanes: [{ id: "main", label: "Main" }], nodes: [node("only", "main", [], "Ship the First Draft")] },
      });
      expect(second.structuredContent?.ok).toBe(true);
      expect(cardText(second)).toBe(0);
      hash = String(second.structuredContent!.hash);

      const caseFixed = await service.call(workspace, "docs_workflow_tree_update_node", {
        ...page, blockId, expected_hash: hash, params: { id: "fork", title: "Fork Into Two Directions" },
      });
      expect(caseFixed.isError).toBeUndefined();
      expect(caseFixed.structuredContent?.ok).toBe(false);
      expect((caseFixed.structuredContent?.issues as Issue[]).map((issue) => issue.check)).toEqual(["workflow-tree.title-length"]);
      hash = String(caseFixed.structuredContent!.hash);

      const fixed = await service.call(workspace, "docs_workflow_tree_update_node", {
        ...page, blockId, expected_hash: hash, params: { id: "alt", title: "Variant B Tries Dense Rows" },
      });
      expect(fixed.isError).toBeUndefined();
      expect(fixed.structuredContent?.ok).toBe(true);
      hash = String(fixed.structuredContent!.hash);

      // "fork" is the parent of "alt" and "merge", so removing it is refused and nothing saves.
      const refused = await service.call(workspace, "docs_workflow_tree_remove_node", {
        ...page, blockId, expected_hash: hash, params: { id: "fork" },
      });
      expect(refused.structuredContent?.ok).toBe(false);
      const read = await service.call(workspace, "docs_read", { project, path: "10-tree" });
      expect(String(read.structuredContent!.hash)).toBe(hash);

      const checked = await service.call(workspace, "docs_check", page);
      expect(isDocsCheckEnvelope(checked.structuredContent)).toBe(true);
      expect(checked.structuredContent?.ok).toBe(true);
      const advisory = (checked.structuredContent?.advisory as Issue[]).map((issue) => issue.check);
      expect(advisory).toContain("workflow-tree.point-title-case");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});

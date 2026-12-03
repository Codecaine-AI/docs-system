import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { createInteractionService } from "../service";

describe("cp8 · State Shape Gate and Card", () => {
  test("gates unnamed, undescribed, example-less, and mismatched state-shapes, pushes <state_shape_card> once, and keeps source advisory", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp8-shape-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "ShapeDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "ShapeDemo",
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
      const projectId = (caps.structuredContent?.projects as Array<{ id: string }>)[0]!.id;
      const begin = await service.call(workspace, "docs_begin", {});
      const taskId = String(begin.structuredContent!.task_id);

      const created = await service.call(workspace, "docs_create", {
        project: projectId,
        path: "10-shape",
        title: "Shape Gate",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);

      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-shape",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "This page tests state-shape gates.",
        task_id: taskId,
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      // Insert a broken state-shape: missing name, missing field description, missing example.
      const badInsert = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-shape",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "state-shape",
        props: {
          fields: [{ name: "taskId", type: "string" }],
        },
        task_id: taskId,
      });
      expect(badInsert.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(badInsert.structuredContent)).toBe(true);
      expect(badInsert.structuredContent?.ok).toBe(false);
      const checks = (badInsert.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check);
      expect(checks).toContain("state-shape.name");
      expect(checks).toContain("state-shape.field-description");
      expect(checks).toContain("state-shape.example-missing");
      expect(
        badInsert.content.some((c) => c.type === "text" && c.text.includes("<state_shape_card>")),
      ).toBe(true);
      const blockId = String(badInsert.structuredContent!.blockId);
      hash = String(badInsert.structuredContent!.hash);

      // Provide a name, description, and an inconsistent example (extra key, missing taskId).
      const mismatch = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-shape",
        expected_hash: hash,
        task_id: taskId,
        ops: [
          {
            type: "updateBlock",
            blockId,
            props: {
              name: "TaskHandle",
              fields: [{ name: "taskId", type: "string", description: "UUID assigned by docs_begin." }],
              example: JSON.stringify({ wrongKey: "abc" }),
            },
          },
        ],
      });
      expect(mismatch.structuredContent?.ok).toBe(false);
      expect((mismatch.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check)).toContain(
        "state-shape.example-consistency",
      );
      hash = String(mismatch.structuredContent!.hash);

      // Fix the example; omit source so state-shape.source stays advisory only.
      const fixed = await service.call(workspace, "docs_state_shape_set_example", {
        project: projectId,
        path: "10-shape",
        blockId,
        params: { example: JSON.stringify({ taskId: "t_9a1b" }) },
        expected_hash: hash,
        task_id: taskId,
      });
      expect(fixed.isError).toBeUndefined();
      expect(fixed.structuredContent?.ok).toBe(true);

      const checked = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-shape",
        task_id: taskId,
      });
      expect(checked.isError).toBeUndefined();
      expect(isDocsCheckEnvelope(checked.structuredContent)).toBe(true);
      expect(checked.structuredContent?.ok).toBe(true);
      const advisoryChecks = (checked.structuredContent?.advisory as Array<{ check: string }>).map((i) => i.check);
      expect(advisoryChecks).toContain("state-shape.source");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("adding a clean field to a legacy undescribed example-less state-shape does not block", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp8-legacy-"));
    const docsDir = join(workspace, "docs");
    const pageDir = join(docsDir, "10-legacy");
    mkdirSync(pageDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "LegacyShape" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "LegacyShape",
        root: "root",
        blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
      }),
    );
    writeFileSync(
      join(pageDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "legacy-shape",
        title: "Legacy Shape",
        root: "root",
        blocks: {
          root: { id: "root", type: "paragraph", props: {}, children: ["p1", "ss1"] },
          p1: { id: "p1", type: "paragraph", text: [{ insert: "Legacy state shape page." }], props: {}, children: [] },
          ss1: {
            id: "ss1",
            type: "state-shape",
            props: {
              name: "LegacyRecord",
              fields: [{ name: "oldKey", type: "string" }],
            },
            children: [],
          },
        },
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
      const projectId = (caps.structuredContent?.projects as Array<{ id: string }>)[0]!.id;
      const begin = await service.call(workspace, "docs_begin", {});
      const taskId = String(begin.structuredContent!.task_id);
      const read = await service.call(workspace, "docs_read", { project: projectId, path: "10-legacy" });
      const hash = String(read.structuredContent!.hash);

      const added = await service.call(workspace, "docs_state_shape_add_field", {
        project: projectId,
        path: "10-legacy",
        blockId: "ss1",
        params: {
          field: { name: "newKey", type: "number", description: "Monotonic sequence counter starting at 1." },
        },
        expected_hash: hash,
        task_id: taskId,
      });
      expect(added.isError).toBeUndefined();
      expect(added.structuredContent?.ok).toBe(true);
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});

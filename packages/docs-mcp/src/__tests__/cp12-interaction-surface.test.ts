import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { createInteractionService } from "../service";

describe("cp12 · Interaction Surface Gate and Card", () => {
  test("gates empty/duplicate/undescribed ops and bad return JSON, pushes <interaction_surface_card> once, and keeps param-description advisory", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp12-is-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "SurfaceDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "SurfaceDemo",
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
        path: "10-surface",
        title: "Surface Gate",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);

      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-surface",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "This page tests interaction surface gates.",
        task_id: taskId,
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      const badInsert = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-surface",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "interaction-surface",
        props: {
          title: "Lock API",
          operations: [
            {
              name: "Lock.acquire",
              kind: "action",
              exampleCall: 'Lock.acquire("10-intro")',
              returnShape: {
                fields: [{ name: "token", type: "string", description: "Lease UUID." }],
                example: JSON.stringify({ extra: 1 }),
              },
            },
            {
              name: "Lock.acquire",
              kind: "action",
              description: "Renews the lease.",
              exampleCall: 'Lock.acquire("10-intro")',
            },
          ],
        },
        task_id: taskId,
      });
      expect(badInsert.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(badInsert.structuredContent)).toBe(true);
      expect(badInsert.structuredContent?.ok).toBe(false);
      const checks = (badInsert.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check);
      expect(checks).toContain("interaction-surface.duplicate-operation");
      expect(checks).toContain("interaction-surface.operation-description");
      expect(checks).toContain("interaction-surface.return-example-json");
      expect(
        badInsert.content.some((c) => c.type === "text" && c.text.includes("<interaction_surface_card>")),
      ).toBe(true);
      const blockId = String(badInsert.structuredContent!.blockId);
      hash = String(badInsert.structuredContent!.hash);

      // Fix all gated issues while leaving one param undescribed: write passes (ok: true), param-description stays advisory.
      const fixed = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-surface",
        expected_hash: hash,
        task_id: taskId,
        ops: [
          {
            type: "updateBlock",
            blockId,
            props: {
              title: "Lock API",
              operations: [
                {
                  name: "Lock.acquire",
                  kind: "action",
                  description: "Creates or renews a 30-second draft lock.",
                  params: [{ name: "page", type: "string" }],
                  returns: "LockResult",
                  returnShape: {
                    fields: [{ name: "token", type: "string", description: "Lease UUID." }],
                    example: JSON.stringify({ token: "l_9a1b" }),
                  },
                  exampleCall: 'Lock.acquire("10-intro")',
                },
              ],
            },
          },
        ],
      });
      expect(fixed.isError).toBeUndefined();
      expect(fixed.structuredContent?.ok).toBe(true);
      // Card was already pushed on the first interaction-surface write and must not repeat.
      expect(
        fixed.content.some((c) => c.type === "text" && c.text.includes("<interaction_surface_card>")),
      ).toBe(false);
      hash = String(fixed.structuredContent!.hash);

      // Empty operations block must gate on interaction-surface.empty-operations.
      const emptyInsert = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-surface",
        expected_hash: hash,
        parentId: "root",
        index: 2,
        type: "interaction-surface",
        props: { title: "Empty API", operations: [] },
        task_id: taskId,
      });
      expect(emptyInsert.structuredContent?.ok).toBe(false);
      expect((emptyInsert.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check)).toContain(
        "interaction-surface.empty-operations",
      );
      const emptyBlockId = String(emptyInsert.structuredContent!.blockId);
      hash = String(emptyInsert.structuredContent!.hash);

      const cleaned = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-surface",
        expected_hash: hash,
        task_id: taskId,
        ops: [{ type: "deleteBlock", blockId: emptyBlockId }],
      });
      expect(cleaned.structuredContent?.ok).toBe(true);

      const checked = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-surface",
        task_id: taskId,
      });
      expect(checked.isError).toBeUndefined();
      expect(isDocsCheckEnvelope(checked.structuredContent)).toBe(true);
      expect(checked.structuredContent?.ok).toBe(true);
      const advisoryChecks = (checked.structuredContent?.advisory as Array<{ check: string }>).map((i) => i.check);
      expect(advisoryChecks).toContain("interaction-surface.param-description");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});

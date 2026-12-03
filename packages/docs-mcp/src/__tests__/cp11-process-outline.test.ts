import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { createInteractionService } from "../service";

describe("cp11 · Process Outline Gate and Card", () => {
  test("gates empty steps, notation prefixes, and depth > 4, pushes <process_outline_card> once, and keeps step-length advisory", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp11-po-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "OutlineDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "OutlineDemo",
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
        path: "10-outline",
        title: "Outline Gate",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);

      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-outline",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "This page tests process outline gates.",
        task_id: taskId,
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      const badInsert = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-outline",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "process-outline",
        props: {
          steps: [
            {
              text: "Save Flow",
              steps: [
                { text: "   " },
                { text: "-> Validate input" },
                {
                  text: "Deep Phase",
                  steps: [{ text: "L2", steps: [{ text: "L3", steps: [{ text: "L4", steps: [{ text: "L5" }] }] }] }],
                },
              ],
            },
          ],
        },
        task_id: taskId,
      });
      expect(badInsert.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(badInsert.structuredContent)).toBe(true);
      expect(badInsert.structuredContent?.ok).toBe(false);
      const checks = (badInsert.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check);
      expect(checks).toContain("process-outline.empty-step");
      expect(checks).toContain("process-outline.notation-prefix");
      expect(checks).toContain("process-outline.depth-cap");
      expect(
        badInsert.content.some((c) => c.type === "text" && c.text.includes("<process_outline_card>")),
      ).toBe(true);
      const blockId = String(badInsert.structuredContent!.blockId);
      hash = String(badInsert.structuredContent!.hash);

      // Fix all gated issues but keep one 23-word two-sentence step: write passes (ok: true), step-length stays advisory.
      const fixed = await service.call(workspace, "docs_process_outline_set_steps", {
        project: projectId,
        path: "10-outline",
        blockId,
        params: {
          steps: [
            {
              text: "Save Flow",
              steps: [
                { text: "Validate expected hash against disk" },
                { text: "Read the expected hash from the request and compare it with disk. Return conflict when they differ and leave the stored document untouched." },
              ],
            },
          ],
        },
        expected_hash: hash,
        task_id: taskId,
      });
      expect(fixed.isError).toBeUndefined();
      expect(fixed.structuredContent?.ok).toBe(true);

      const checked = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-outline",
        task_id: taskId,
      });
      expect(checked.isError).toBeUndefined();
      expect(isDocsCheckEnvelope(checked.structuredContent)).toBe(true);
      expect(checked.structuredContent?.ok).toBe(true);
      const advisoryChecks = (checked.structuredContent?.advisory as Array<{ check: string }>).map((i) => i.check);
      expect(advisoryChecks).toContain("process-outline.step-length");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});

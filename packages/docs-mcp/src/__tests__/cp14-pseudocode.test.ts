import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { createInteractionService } from "../service";

describe("cp14 · Pseudocode Gate and Card", () => {
  test("gates empty, fenced, code-syntax, and diff-no-changes, pushes <pseudocode_card> once, and keeps line-width/length advisory", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp14-ps-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "PseudoDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "PseudoDemo",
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
        path: "10-pseudo",
        title: "Pseudocode Gate",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);

      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-pseudo",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "This page tests pseudocode gates.",
        task_id: taskId,
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      // 1) Fenced body + code syntax + diff:true with no +/- markers all gate, and <pseudocode_card> pushes once.
      const badInsert = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-pseudo",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "pseudocode",
        props: { diff: true },
        markdown: " ```\n if a === b && c ?? 0 -> return items[0]\n ```",
        task_id: taskId,
      });
      expect(badInsert.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(badInsert.structuredContent)).toBe(true);
      expect(badInsert.structuredContent?.ok).toBe(false);
      const checks = (badInsert.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check);
      expect(checks).toContain("pseudocode.fenced-body");
      expect(checks).toContain("pseudocode.code-syntax");
      expect(checks).toContain("pseudocode.diff-no-changes");
      expect(
        badInsert.content.some((c) => c.type === "text" && c.text.includes("<pseudocode_card>")),
      ).toBe(true);
      const blockId = String(badInsert.structuredContent!.blockId);
      hash = String(badInsert.structuredContent!.hash);

      // 2) Empty pseudocode gates on pseudocode.empty and card does NOT repeat.
      const emptyUpdate = await service.call(workspace, "docs_write_text", {
        project: projectId,
        path: "10-pseudo",
        blockId,
        expected_hash: hash,
        markdown: "   ",
        task_id: taskId,
      });
      expect(emptyUpdate.structuredContent?.ok).toBe(false);
      expect((emptyUpdate.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check)).toContain(
        "pseudocode.empty",
      );
      expect(
        emptyUpdate.content.some((c) => c.type === "text" && c.text.includes("<pseudocode_card>")),
      ).toBe(false);
      hash = String(emptyUpdate.structuredContent!.hash);

      // 3) Fix all gated issues while keeping >80-char line + >45 lines (both advisory only): write passes (ok: true).
      const longCleanLine =
        "+  read current hash from doc.json and verify expectedHash matches the stored revision value before writing";
      const extraSteps = Array.from({ length: 44 }, (_, i) => `   record step ${i + 1}`);
      const fixed = await service.call(workspace, "docs_write_text", {
        project: projectId,
        path: "10-pseudo",
        blockId,
        expected_hash: hash,
        markdown: [
          " saveDocument(path, expectedHash)       // store.ts:142",
          "-  write updated doc.json directly",
          longCleanLine,
          ...extraSteps,
        ].join("\n"),
        task_id: taskId,
      });
      expect(fixed.isError).toBeUndefined();
      expect(fixed.structuredContent?.ok).toBe(true);

      const checked = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-pseudo",
        task_id: taskId,
      });
      expect(isDocsCheckEnvelope(checked.structuredContent)).toBe(true);
      expect(checked.structuredContent?.ok).toBe(true);
      const advisoryChecks = (checked.structuredContent?.advisory as Array<{ check: string }>).map((i) => i.check);
      expect(advisoryChecks).toContain("pseudocode.line-width");
      expect(advisoryChecks).toContain("pseudocode.length");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});

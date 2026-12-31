import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { createInteractionService } from "../service";

describe("cp10 · HTML Block Gate and Card", () => {
  test("gates empty html, external subresources, and unflagged scripts, pushes <html_card> once, and keeps html.text-heavy advisory", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp10-html-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "HtmlDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "HtmlDemo",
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
        path: "10-html",
        title: "HTML Gate",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);

      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-html",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "This page tests HTML block gates.",
        task_id: taskId,
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      const badInsert = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-html",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "html",
        props: {
          html: `<img src="https://cdn.example.com/pic.png" /><script>console.log(1)</script>`,
        },
        task_id: taskId,
      });
      expect(badInsert.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(badInsert.structuredContent)).toBe(true);
      expect(badInsert.structuredContent?.ok).toBe(false);
      const checks = (badInsert.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check);
      expect(checks).not.toContain("html.empty");
      expect(checks).toContain("html.external-resource");
      expect(checks).toContain("html.script-flag");
      expect(
        badInsert.content.some((c) => c.type === "text" && c.text.includes("<html_card>")),
      ).toBe(true);
      const blockId = String(badInsert.structuredContent!.blockId);
      hash = String(badInsert.structuredContent!.hash);

      const empty = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-html",
        expected_hash: hash,
        task_id: taskId,
        ops: [{ type: "updateBlock", blockId, props: { html: " " } }],
      });
      expect(empty.structuredContent?.issues).toContainEqual(expect.objectContaining({ check: "html.empty" }));
      hash = String(empty.structuredContent!.hash);

      // Fix gated issues with a self-contained >350-word HTML block: write passes (ok: true), html.text-heavy stays advisory.
      const fixed = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-html",
        expected_hash: hash,
        task_id: taskId,
        ops: [
          {
            type: "updateBlock",
            blockId,
            props: {
              allowScripts: true,
              html: `<div style="padding:12px;color:#fff">${Array(360).fill("word").join(" ")}</div><script>window.__ok = true;</script>`,
            },
          },
        ],
      });
      expect(fixed.isError).toBeUndefined();
      expect(fixed.structuredContent?.ok).toBe(true);

      const checked = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-html",
        task_id: taskId,
      });
      expect(checked.isError).toBeUndefined();
      expect(isDocsCheckEnvelope(checked.structuredContent)).toBe(true);
      expect(checked.structuredContent?.ok).toBe(true);
      const advisoryChecks = (checked.structuredContent?.advisory as Array<{ check: string }>).map((i) => i.check);
      expect(advisoryChecks).toContain("html.text-heavy");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});

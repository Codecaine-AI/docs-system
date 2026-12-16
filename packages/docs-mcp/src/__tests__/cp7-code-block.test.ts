import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { COMPONENT_MICRO_CARDS } from "../authoring-guide";
import { createInteractionService } from "../service";

describe("cp7 · Code Block Gate and Card", () => {
  test("gates empty, fenced, missing-language, and blank-note code blocks while keeping code.length advisory", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp7-code-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "CodeDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "CodeDemo",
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
        path: "10-code",
        title: "Code Gate",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);

      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-code",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "This page tests code block gates.",
        task_id: taskId,
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      // Insert a fenced code block with no language and an empty annotation note.
      const badInsert = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-code",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "code",
        props: { annotations: [{ lines: "1", note: "   " }] },
        markdown: "```ts\nconst port = 4820;\n```",
        task_id: taskId,
      });
      expect(badInsert.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(badInsert.structuredContent)).toBe(true);
      expect(badInsert.structuredContent?.ok).toBe(false);
      const checks = (badInsert.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check);
      expect(checks).toContain("code.language");
      expect(checks).toContain("code.fenced-body");
      expect(checks).toContain("code.annotation-note");
      expect(badInsert.content.at(-1)).toEqual({
        type: "text",
        text: COMPONENT_MICRO_CARDS.code,
      });
      hash = String(badInsert.structuredContent!.hash);

      // Fix the block with a 65-line valid TypeScript listing: write passes (ok: true), code.length is advisory only.
      const blockId = String(badInsert.structuredContent!.blockId);
      const longLines = Array.from({ length: 65 }, (_, i) => `const step${i} = ${i};`).join("\n");
      const fixed = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-code",
        expected_hash: hash,
        task_id: taskId,
        ops: [
          {
            type: "updateBlock",
            blockId,
            props: { language: "typescript", annotations: [{ lines: "1", note: "Initializes step0." }] },
            text: [{ insert: longLines }],
          },
        ],
      });
      expect(fixed.isError).toBeUndefined();
      expect(fixed.structuredContent?.ok).toBe(true);

      const check = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-code",
        task_id: taskId,
      });
      expect(check.isError).toBeUndefined();
      expect(isDocsCheckEnvelope(check.structuredContent)).toBe(true);
      expect(check.structuredContent?.ok).toBe(true);
      const advisoryChecks = (check.structuredContent?.advisory as Array<{ check: string }>).map((i) => i.check);
      expect(advisoryChecks).toContain("code.length");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("editing an existing legacy fenced code block with a valid annotation does not block", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp7-legacy-"));
    const docsDir = join(workspace, "docs");
    const pageDir = join(docsDir, "10-legacy");
    mkdirSync(pageDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "LegacyCode" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "LegacyCode",
        root: "root",
        blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
      }),
    );
    writeFileSync(
      join(pageDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "legacy-code",
        title: "Legacy Code",
        root: "root",
        blocks: {
          root: { id: "root", type: "paragraph", props: {}, children: ["p1", "c1"] },
          p1: { id: "p1", type: "paragraph", text: [{ insert: "Legacy code page." }], props: {}, children: [] },
          c1: {
            id: "c1",
            type: "code",
            props: { language: "ts" },
            text: [{ insert: "```ts\nconst x = 1;\n```" }],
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

      const annotated = await service.call(workspace, "docs_code_set_annotation", {
        project: projectId,
        path: "10-legacy",
        blockId: "c1",
        params: { lines: "2", note: "Declares x." },
        expected_hash: hash,
        task_id: taskId,
      });
      expect(annotated.isError).toBeUndefined();
      expect(annotated.structuredContent?.ok).toBe(true);
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("docs_insert and docs_write_text store code block text verbatim without inline markdown parsing", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp7-verbatim-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "VerbatimCode" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "VerbatimCode",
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
        path: "10-verbatim",
        title: "Verbatim Code",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);
      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-verbatim",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "Verbatim code test.",
        task_id: taskId,
      });
      hash = String(intro.structuredContent!.hash);

      const initialCode = "const msg = `hello ${user_name}`; // **bold** _italic_";
      const inserted = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-verbatim",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "code",
        props: { language: "typescript" },
        markdown: initialCode,
        task_id: taskId,
      });
      expect(inserted.structuredContent?.ok).toBe(true);
      const blockId = String(inserted.structuredContent!.blockId);
      hash = String(inserted.structuredContent!.hash);

      const afterInsert = JSON.parse(readFileSync(join(docsDir, "10-verbatim/doc.json"), "utf8"));
      expect(afterInsert.blocks[blockId].text).toEqual([{ insert: initialCode }]);

      const replacedCode = "**a** _b_ `c`";
      const rewritten = await service.call(workspace, "docs_write_text", {
        project: projectId,
        path: "10-verbatim",
        expected_hash: hash,
        blockId,
        markdown: replacedCode,
        task_id: taskId,
      });
      expect(rewritten.structuredContent?.ok).toBe(true);
      const afterWrite = JSON.parse(readFileSync(join(docsDir, "10-verbatim/doc.json"), "utf8"));
      expect(afterWrite.blocks[blockId].text).toEqual([{ insert: replacedCode }]);
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });
});

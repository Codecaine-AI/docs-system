import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { createInteractionService } from "../service";

describe("cp6 · Structured Table Gate and Card", () => {
  test("gates bad structured tables, pushes <structured_table_card> once, and keeps single-row advisory", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp6-table-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "TableDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "TableDemo",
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
        path: "10-tables",
        title: "Table Gate",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);

      // Opening paragraph so the page has a valid opener
      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-tables",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "This page tests structured table gates.",
        task_id: taskId,
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      // Insert a bad structured table: 7 columns, duplicate header, empty rows
      const badInsert = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-tables",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "structured-table",
        props: {
          columns: ["Name", "name", "C3", "C4", "C5", "C6", "C7"],
          rows: [],
        },
        task_id: taskId,
      });
      expect(badInsert.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(badInsert.structuredContent)).toBe(true);
      expect(badInsert.structuredContent?.ok).toBe(false);
      const badChecks = (badInsert.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check);
      expect(badChecks).toContain("structured-table.empty-rows");
      expect(badChecks).toContain("structured-table.header-names");
      expect(badChecks).toContain("structured-table.column-cap");
      // First touch delivers <structured_table_card> out-of-band
      expect(
        badInsert.content.some((c) => c.type === "text" && c.text.includes("<structured_table_card>")),
      ).toBe(true);
      hash = String(badInsert.structuredContent!.hash);

      // Replace with a 1-row clean table: write passes (ok: true), single-row stays advisory in docs_check
      const blockId = (badInsert.structuredContent?.issues as Array<{ block: string }>)[0]!.block;
      const fixed = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-tables",
        expected_hash: hash,
        task_id: taskId,
        ops: [
          {
            type: "updateBlock",
            blockId,
            props: {
              columns: ["Rule", "Mode"],
              rows: [["column-cap", "gate"]],
            },
          },
        ],
      });
      expect(fixed.isError).toBeUndefined();
      expect(fixed.structuredContent?.ok).toBe(true);

      const check = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-tables",
        task_id: taskId,
      });
      expect(check.isError).toBeUndefined();
      expect(isDocsCheckEnvelope(check.structuredContent)).toBe(true);
      expect(check.structuredContent?.ok).toBe(true);
      const advisoryChecks = (check.structuredContent?.advisory as Array<{ check: string }>).map((i) => i.check);
      expect(advisoryChecks).toContain("structured-table.single-row");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("editing an existing legacy over-cap and dense table with a clean row does not block", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp6-legacy-"));
    const docsDir = join(workspace, "docs");
    const pageDir = join(docsDir, "10-legacy");
    mkdirSync(pageDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "LegacyTable" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "LegacyTable",
        root: "root",
        blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
      }),
    );
    const legacyDense = Array(45).fill("legacyword").join(" ");
    writeFileSync(
      join(pageDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "legacy-doc",
        title: "Legacy Tables",
        root: "root",
        blocks: {
          root: { id: "root", type: "paragraph", props: {}, children: ["p1", "tbl1"] },
          p1: { id: "p1", type: "paragraph", text: [{ insert: "Legacy table page." }], props: {}, children: [] },
          tbl1: {
            id: "tbl1",
            type: "structured-table",
            props: {
              columns: ["C1", "C2", "C3", "C4", "C5", "C6", "C7", "C8"],
              rows: [
                ["r1", legacyDense, "a", "b", "c", "d", "e", "f"],
                ["r2", "ok", "a", "b", "c", "d", "e", "f"],
              ],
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

      // Insert a clean row at index 0, shifting the legacy dense cell to row 2.
      const added = await service.call(workspace, "docs_structured_table_add_row", {
        project: projectId,
        path: "10-legacy",
        blockId: "tbl1",
        params: {
          index: 0,
          cells: ["r0", "short", "a", "b", "c", "d", "e", "f"],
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

import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { createInteractionService } from "../service";

describe("cp9 · File Tree and File Explorer Gate and Cards", () => {
  test("gates bad paths, duplicates, and rename mismatches, pushes <file_tree_card> once, and keeps note-length advisory", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp9-tree-"));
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
      const projectId = (caps.structuredContent?.projects as Array<{ id: string }>)[0]!.id;
      const begin = await service.call(workspace, "docs_begin", {});
      const taskId = String(begin.structuredContent!.task_id);

      const created = await service.call(workspace, "docs_create", {
        project: projectId,
        path: "10-tree",
        title: "Tree Gate",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);

      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-tree",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "This page tests file tree gates.",
        task_id: taskId,
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      const badInsert = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-tree",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "file-tree",
        props: {
          entries: [
            { path: "./src/a.ts", note: "Malformed leading dot-slash" },
            { path: "src/b.ts", change: "renamed" },
            { path: "src/b.ts", note: "Duplicate path" },
          ],
        },
        task_id: taskId,
      });
      expect(badInsert.isError).toBeUndefined();
      expect(isAgentMutationEnvelope(badInsert.structuredContent)).toBe(true);
      expect(badInsert.structuredContent?.ok).toBe(false);
      const checks = (badInsert.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check);
      expect(checks).toContain("file-tree.path-format");
      expect(checks).toContain("file-tree.duplicate-path");
      expect(checks).toContain("file-tree.rename-from");
      expect(
        badInsert.content.some((c) => c.type === "text" && c.text.includes("<file_tree_card>")),
      ).toBe(true);
      const blockId = String(badInsert.structuredContent!.blockId);
      hash = String(badInsert.structuredContent!.hash);

      // Fix all gated issues but keep a 21-word note: write passes (ok: true), note-length stays advisory.
      const fixed = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-tree",
        expected_hash: hash,
        task_id: taskId,
        ops: [
          {
            type: "updateBlock",
            blockId,
            props: {
              entries: [
                { path: "src/a.ts", note: Array(21).fill("detail").join(" ") },
                { path: "src/b.ts", change: "renamed", from: "src/old-b.ts", note: "Moved write gate here" },
              ],
            },
          },
        ],
      });
      expect(fixed.isError).toBeUndefined();
      expect(fixed.structuredContent?.ok).toBe(true);

      const checked = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-tree",
        task_id: taskId,
      });
      expect(checked.isError).toBeUndefined();
      expect(isDocsCheckEnvelope(checked.structuredContent)).toBe(true);
      expect(checked.structuredContent?.ok).toBe(true);
      const advisoryChecks = (checked.structuredContent?.advisory as Array<{ check: string }>).map((i) => i.check);
      expect(advisoryChecks).toContain("file-tree.note-length");

      // Failing file-explorer write pushes <file_explorer_card> out-of-band.
      const badExplorer = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-tree",
        expected_hash: String(fixed.structuredContent!.hash),
        parentId: "root",
        index: 2,
        type: "file-explorer",
        props: { title: "Bad Explorer", entries: [{ path: "src/dir" }, { path: "src/dir/" }] },
        task_id: taskId,
      });
      expect(badExplorer.isError).toBeUndefined();
      expect(badExplorer.structuredContent?.ok).toBe(false);
      expect((badExplorer.structuredContent?.issues as Array<{ check: string }>).map((i) => i.check)).toContain(
        "file-tree.duplicate-path",
      );
      expect(
        badExplorer.content.some((c) => c.type === "text" && c.text.includes("<file_explorer_card>")),
      ).toBe(true);
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("adding a clean entry to a legacy malformed file-explorer does not block", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp9-legacy-"));
    const docsDir = join(workspace, "docs");
    const pageDir = join(docsDir, "10-legacy");
    mkdirSync(pageDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "LegacyTree" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "LegacyTree",
        root: "root",
        blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
      }),
    );
    writeFileSync(
      join(pageDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "legacy-tree",
        title: "Legacy Tree",
        root: "root",
        blocks: {
          root: { id: "root", type: "paragraph", props: {}, children: ["p1", "fx1"] },
          p1: { id: "p1", type: "paragraph", text: [{ insert: "Legacy explorer page." }], props: {}, children: [] },
          fx1: {
            id: "fx1",
            type: "file-explorer",
            props: {
              title: "Legacy slice",
              entries: [{ path: "./legacy.ts", note: "Old path format" }],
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

      const added = await service.call(workspace, "docs_file_explorer_add_entry", {
        project: projectId,
        path: "10-legacy",
        blockId: "fx1",
        params: { path: "src/fresh.ts", note: "Fresh clean entry", change: "added" },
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

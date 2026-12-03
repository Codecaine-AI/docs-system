import { describe, expect, test } from "bun:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isAgentMutationEnvelope, isDocsCheckEnvelope } from "@codecaine-ai/docs-model";
import { COMPONENT_MICRO_CARDS, CORE_RULE_REGISTRY } from "../authoring-guide";
import { createInteractionService } from "../service";

describe("cp16 · Rare Engineering Block Checks (stack, call-stack, component-tree, file-explorer)", () => {
  test("gates bad stack, call-stack, component-tree, and file-explorer blocks, pushes cards, and routes advisory rules cleanly", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp16-rare-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(docsDir, { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "RareDemo" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "RareDemo",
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
        path: "10-rare",
        title: "Rare Engineering Gate",
        expected_absent: true,
        task_id: taskId,
      });
      let hash = String(created.structuredContent!.hash);

      const intro = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-rare",
        expected_hash: hash,
        parentId: "root",
        index: 0,
        type: "paragraph",
        markdown: "This page tests rare engineering block gates.",
        task_id: taskId,
      });
      expect(intro.structuredContent?.ok).toBe(true);
      hash = String(intro.structuredContent!.hash);

      // 1) Bad stack gates on badge-repeats-name, badge-file-path, and vague-boundary-rule; pushes <stack_card>.
      const badStack = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-rare",
        expected_hash: hash,
        parentId: "root",
        index: 1,
        type: "stack",
        props: {
          nodes: [
            {
              name: "Host app",
              badge: "host",
              detail:
                "Runs the workbench UI and routes requests across every single package and helper in the whole monorepo with many extra words",
              uses: true,
            },
            {
              name: "Model",
              badge: "packages/docs-model/src/index.ts",
              detail: "Pure schema and lint rules",
            },
          ],
          boundaries: [{ after: "Host app", rule: "Lexical checks" }],
        },
        task_id: taskId,
      });
      expect(isAgentMutationEnvelope(badStack.structuredContent)).toBe(true);
      expect(badStack.structuredContent?.ok).toBe(false);
      const stackChecks = ((badStack.structuredContent?.issues as Array<{ check: string }>) ?? []).map((i) => i.check).sort();
      expect(stackChecks).toEqual([
        "stack.badge-file-path",
        "stack.badge-repeats-name",
        "stack.vague-boundary-rule",
      ]);
      expect(badStack.content.map((c) => (c.type === "text" ? c.text : "")).join("\n")).toContain("<stack_card>");
      const stackBlockId = String(badStack.structuredContent!.blockId);
      hash = String(badStack.structuredContent!.hash);

      // 2) Bad call-stack gates on branch-empty, branch-prefix, and source-format; pushes <call_stack_card>.
      const badCs = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-rare",
        expected_hash: hash,
        parentId: "root",
        index: 2,
        type: "call-stack",
        props: {
          frames: [
            {
              text: "applyOps()",
              source: "/Users/Ford/repo/tools.ts:12",
              comment:
                "this aligned comment explains way too many unrelated implementation facts across more than eighteen words so the column wraps badly",
              frames: [{ text: "? args.write", kind: "branch", frames: [] }],
            },
          ],
        },
        task_id: taskId,
      });
      expect(badCs.structuredContent?.ok).toBe(false);
      const csChecks = ((badCs.structuredContent?.issues as Array<{ check: string }>) ?? []).map((i) => i.check).sort();
      expect(csChecks).toEqual([
        "call-stack.branch-empty",
        "call-stack.branch-prefix",
        "call-stack.source-format",
      ]);
      expect(badCs.content.map((c) => (c.type === "text" ? c.text : "")).join("\n")).toContain("<call_stack_card>");
      const csBlockId = String(badCs.structuredContent!.blockId);
      hash = String(badCs.structuredContent!.hash);

      // 3) Bad component-tree gates on bare-ellipsis, memo-hook, branch-prefix, and source-format; pushes <component_tree_card>.
      const badCt = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-rare",
        expected_hash: hash,
        parentId: "root",
        index: 3,
        type: "component-tree",
        props: {
          nodes: [
            {
              text: "<DocPage doc={doc} …>",
              source: "DocPage.tsx",
              nodes: [
                { text: "useMemo(() => build(), [doc])", kind: "hook" },
                {
                  text: "? isOpen",
                  kind: "branch",
                  nodes: [{ text: "<Modal />" }],
                },
              ],
            },
          ],
        },
        task_id: taskId,
      });
      expect(badCt.structuredContent?.ok).toBe(false);
      const ctChecks = ((badCt.structuredContent?.issues as Array<{ check: string }>) ?? []).map((i) => i.check).sort();
      expect(ctChecks).toEqual([
        "component-tree.bare-ellipsis",
        "component-tree.branch-prefix",
        "component-tree.memo-hook",
        "component-tree.source-format",
      ]);
      expect(badCt.content.map((c) => (c.type === "text" ? c.text : "")).join("\n")).toContain("<component_tree_card>");
      const ctBlockId = String(badCt.structuredContent!.blockId);
      hash = String(badCt.structuredContent!.hash);

      // 4) Bad file-explorer title gates on file-explorer.title-is-path and pushes <file_explorer_card>.
      const badFx = await service.call(workspace, "docs_insert", {
        project: projectId,
        path: "10-rare",
        expected_hash: hash,
        parentId: "root",
        index: 4,
        type: "file-explorer",
        props: {
          title: "/Users/Ford/workspace/docs",
          entries: [{ path: "packages/docs-model/src/index.ts", change: "modified", note: "Exports new lint rules" }],
        },
        task_id: taskId,
      });
      expect(badFx.structuredContent?.ok).toBe(false);
      expect(((badFx.structuredContent?.issues as Array<{ check: string }>) ?? []).map((i) => i.check)).toEqual([
        "file-explorer.title-is-path",
      ]);
      expect(badFx.content.map((c) => (c.type === "text" ? c.text : "")).join("\n")).toContain("<file_explorer_card>");
      const fxBlockId = String(badFx.structuredContent!.blockId);
      hash = String(badFx.structuredContent!.hash);

      // 5) Fix all gated issues while leaving advisory stack.detail-length and call-stack.comment-length open.
      const fixed = await service.call(workspace, "docs_apply_ops", {
        project: projectId,
        path: "10-rare",
        expected_hash: hash,
        task_id: taskId,
        ops: [
          {
            type: "updateBlock",
            blockId: stackBlockId,
            props: {
              nodes: [
                {
                  name: "Host app",
                  badge: "workbench",
                  detail:
                    "Runs the workbench UI and routes requests across every single package and helper in the whole monorepo with many extra words",
                  uses: true,
                },
                { name: "Model", badge: "pure", detail: "packages/docs-model · schema, lint" },
              ],
              boundaries: [{ after: "Host app", rule: "Model imports no React or DOM modules." }],
            },
          },
          {
            type: "updateBlock",
            blockId: csBlockId,
            props: {
              frames: [
                {
                  text: "applyOps()",
                  source: "packages/docs-mcp/src/tools.ts:12",
                  comment:
                    "this aligned comment explains way too many unrelated implementation facts across more than eighteen words so the column wraps badly",
                  frames: [
                    {
                      text: "args.write",
                      kind: "branch",
                      frames: [{ text: "store.write()", source: "packages/docs-server/src/store.ts:88" }],
                    },
                  ],
                },
              ],
            },
          },
          {
            type: "updateBlock",
            blockId: ctBlockId,
            props: {
              nodes: [
                {
                  text: "<DocPage doc={doc}>",
                  source: "packages/docs-workbench/web/src/DocPage.tsx:12",
                  nodes: [
                    {
                      text: "isOpen",
                      kind: "branch",
                      nodes: [{ text: "<Modal />", source: "packages/docs-workbench/web/src/Modal.tsx:9" }],
                    },
                  ],
                },
              ],
            },
          },
          {
            type: "updateBlock",
            blockId: fxBlockId,
            props: {
              title: "CP16 lint rule changes",
              entries: [{ path: "packages/docs-model/src/index.ts", change: "modified", note: "Exports new lint rules" }],
            },
          },
        ],
      });
      expect(fixed.structuredContent?.ok).toBe(true);
      expect(fixed.structuredContent?.issues).toBeUndefined();

      // docs_check passes with ok: true while surfacing the 2 advisory findings.
      const check = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-rare",
        task_id: taskId,
      });
      expect(isDocsCheckEnvelope(check.structuredContent)).toBe(true);
      expect(check.structuredContent?.ok).toBe(true);
      expect(check.structuredContent?.blocking).toBeUndefined();
      const advisoryChecks = ((check.structuredContent?.advisory as Array<{ check: string }>) ?? []).map((i) => i.check);
      expect(advisoryChecks).toContain("stack.detail-length");
      expect(advisoryChecks).toContain("call-stack.comment-length");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("untouched legacy file-explorer path title and call-stack ? branch do not block unrelated prose edits", async () => {
    const workspace = mkdtempSync(join(tmpdir(), "docs-cp16-legacy-"));
    const docsDir = join(workspace, "docs");
    mkdirSync(join(docsDir, "10-legacy"), { recursive: true });
    writeFileSync(join(docsDir, "codecaine.docs.json"), JSON.stringify({ name: "LegacyRare" }));
    writeFileSync(
      join(docsDir, "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "root-doc",
        title: "LegacyRare",
        root: "root",
        blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
      }),
    );
    writeFileSync(
      join(docsDir, "10-legacy", "doc.json"),
      JSON.stringify({
        schemaVersion: 1,
        id: "legacy-rare-doc",
        title: "Legacy Rare Blocks",
        root: "root",
        blocks: {
          root: { id: "root", type: "paragraph", props: {}, children: ["p1", "fx1", "cs1"] },
          p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Original intro paragraph." }], children: [] },
          fx1: {
            id: "fx1",
            type: "file-explorer",
            props: { title: "/Users/Ford/workspace", entries: [{ path: "a.ts", change: "modified" }] },
            children: [],
          },
          cs1: {
            id: "cs1",
            type: "call-stack",
            props: {
              frames: [{ text: "run()", frames: [{ text: "? ok", kind: "branch", frames: [{ text: "done()" }] }] }],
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

      const edit = await service.call(workspace, "docs_write_text", {
        project: projectId,
        path: "10-legacy",
        blockId: "p1",
        expected_hash: hash,
        markdown: "Updated intro paragraph.",
        task_id: taskId,
      });
      expect(edit.structuredContent?.ok).toBe(true);
      expect(edit.structuredContent?.issues).toBeUndefined();

      const checked = await service.call(workspace, "docs_check", {
        project: projectId,
        path: "10-legacy",
        task_id: taskId,
      });
      expect(checked.structuredContent?.ok).toBe(true);
      const advisory = ((checked.structuredContent?.advisory as Array<{ check: string }>) ?? []).map((a) => a.check);
      expect(advisory).toContain("file-explorer.title-is-path");
      expect(advisory).toContain("call-stack.branch-prefix");
    } finally {
      await service.close();
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  test("all 4 cp16 XML cards cover every registry rule with zero semicolons or em dashes", () => {
    for (const cardName of ["stack", "call-stack", "component-tree", "file-explorer"] as const) {
      const xml = COMPONENT_MICRO_CARDS[cardName];
      expect(xml).toBeDefined();
      expect(xml).not.toContain(";");
      expect(xml).not.toContain("—");
      const rules = CORE_RULE_REGISTRY.filter((r) => r.card === cardName);
      expect(rules.length).toBeGreaterThan(0);
      for (const rule of rules) {
        expect(xml).toContain(rule.id);
      }
    }
  });
});

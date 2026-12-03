import { describe, expect, it } from "bun:test";
import type { DocDocument } from "../../doc-schema";
import {
  callStackLintRules,
  componentTreeExtraLintRules,
  fileExplorerLintRules,
  runLintRules,
  stackExtraLintRules,
} from "../../lint/index";

const CP16_RULES = [
  ...stackExtraLintRules,
  ...callStackLintRules,
  ...componentTreeExtraLintRules,
  ...fileExplorerLintRules,
];

function makeDoc(blocks: DocDocument["blocks"]): DocDocument {
  return {
    schemaVersion: 1,
    id: "doc-cp16",
    title: "CP16 Rare Engineering Test",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: Object.keys(blocks) },
      ...blocks,
    },
  };
}

describe("cp16 rare engineering block lint rules", () => {
  it("passes clean stack, call-stack, component-tree, and file-explorer blocks with zero findings", () => {
    const doc = makeDoc({
      s1: {
        id: "s1",
        type: "stack",
        props: {
          nodes: [
            {
              name: "Docs workbench",
              badge: "host",
              detail: "packages/docs-workbench · docs serve and export",
              uses: true,
            },
            {
              name: "Docs model",
              badge: "pure",
              detail: "packages/docs-model · schema and lints",
            },
          ],
          boundaries: [
            {
              after: "Docs workbench",
              rule: "docs-model never imports React, DOM, or host-app code",
            },
          ],
        },
        children: [],
      },
      cs1: {
        id: "cs1",
        type: "call-stack",
        props: {
          frames: [
            {
              text: "docs_apply_ops({ path, expected_hash, ops })",
              comment: "MCP tool handler, one atomic op batch",
              source: "packages/docs-mcp/src/tools.ts:476",
              frames: [
                {
                  text: "!validated.ok",
                  kind: "branch",
                  source: "packages/docs-server/src/doc-ops.ts:87-92",
                  frames: [
                    {
                      text: "return failure(validated.issues)",
                      comment: "keeps disk file untouched",
                      source: "packages/docs-server/src/doc-ops.ts:88",
                    },
                  ],
                },
              ],
            },
          ],
        },
        children: [],
      },
      ct1: {
        id: "ct1",
        type: "component-tree",
        props: {
          nodes: [
            {
              text: "<SessionPage>",
              source: "app/src/pages/session/page.tsx:39",
              nodes: [
                {
                  text: "useApi<SessionResponse>(path)",
                  kind: "hook",
                  comment: "loads session state and plan",
                  source: "app/src/pages/session/page.tsx:42",
                },
                {
                  text: 'view.kind === "plan"',
                  kind: "branch",
                  source: "app/src/pages/session/_components/ReadingColumn/index.tsx:158",
                  nodes: [
                    {
                      text: "<PlanView />",
                      change: "added",
                    },
                  ],
                },
              ],
            },
          ],
        },
        children: [],
      },
      fx1: {
        id: "fx1",
        type: "file-explorer",
        props: {
          title: "File-tree refactor slice",
          entries: [
            { path: "packages/docs-model/src/components/stack/lint.ts", change: "modified", note: "Adds cp16 stack rules" },
          ],
        },
        children: [],
      },
      fx2: {
        id: "fx2",
        type: "file-explorer",
        props: {
          title: "API/CLI changes",
          entries: [
            { path: "packages/docs-cli/src/index.ts", change: "modified" },
          ],
        },
        children: [],
      },
    });

    const report = runLintRules(doc, { phase: "complete" }, CP16_RULES);
    expect(report.findings).toEqual([]);
  });

  it("flags stack empty-nodes, badge file path, vague boundary rule, and overlong detail", () => {
    const doc = makeDoc({
      sEmpty: {
        id: "sEmpty",
        type: "stack",
        props: { nodes: [] },
        children: [],
      },
      sBad: {
        id: "sBad",
        type: "stack",
        props: {
          nodes: [
            {
              name: "Parser",
              badge: "packages/docs-model/src/parse.ts",
              detail:
                "This detail text intentionally stretches past one hundred and ten characters so it wraps across multiple lines inside the narrow stack node card layout.",
              uses: true,
            },
            {
              name: "Store",
              badge: "store.ts",
              detail: "Writes bundles",
            },
          ],
          boundaries: [
            { after: "Parser", rule: "Lexical checks" },
          ],
        },
        children: [],
      },
    });

    const report = runLintRules(doc, { phase: "complete" }, CP16_RULES);
    const byRule = report.findings.map((f) => `${f.blockId}:${f.ruleId}`).sort();
    expect(byRule).toEqual([
      "sBad:stack.badge-file-path",
      "sBad:stack.badge-file-path",
      "sBad:stack.detail-length",
      "sBad:stack.vague-boundary-rule",
      "sEmpty:stack.empty-nodes",
    ]);
  });

  it("flags call-stack and component-tree empty, branch-empty, branch-prefix, memo-hook, bad source, and long comment", () => {
    const longComment =
      "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen";
    const doc = makeDoc({
      csEmpty: { id: "csEmpty", type: "call-stack", props: { frames: [] }, children: [] },
      csBad: {
        id: "csBad",
        type: "call-stack",
        props: {
          frames: [
            {
              text: "applyOps()",
              source: "/Users/Ford/repo/tools.ts:10",
              comment: longComment,
              frames: [
                {
                  text: "? args.write",
                  kind: "branch",
                  source: "packages/docs-mcp/src/tools.ts",
                },
              ],
            },
          ],
        },
        children: [],
      },
      ctEmpty: { id: "ctEmpty", type: "component-tree", props: { nodes: [] }, children: [] },
      ctBad: {
        id: "ctBad",
        type: "component-tree",
        props: {
          nodes: [
            {
              text: "<EditorShell>",
              source: "src/editor.tsx:20-10",
              nodes: [
                { text: "useMemo(() => compute(a), [a])", kind: "hook" },
                { text: "useCallback(onSave, [onSave])", kind: "hook" },
                { text: "? hasError", kind: "branch", comment: longComment },
              ],
            },
          ],
        },
        children: [],
      },
    });

    const report = runLintRules(doc, { phase: "complete" }, CP16_RULES);
    const byRule = report.findings.map((f) => `${f.blockId}:${f.ruleId}`).sort();
    expect(byRule).toEqual([
      "csBad:call-stack.branch-empty",
      "csBad:call-stack.branch-prefix",
      "csBad:call-stack.comment-length",
      "csBad:call-stack.source-format",
      "csBad:call-stack.source-format",
      "csEmpty:call-stack.empty-frames",
      "ctBad:component-tree.branch-empty",
      "ctBad:component-tree.branch-prefix",
      "ctBad:component-tree.comment-length",
      "ctBad:component-tree.memo-hook",
      "ctBad:component-tree.memo-hook",
      "ctBad:component-tree.source-format",
      "ctEmpty:component-tree.empty-nodes",
    ]);
  });

  it("flags file-explorer titles that are raw folder paths while allowing prose titles", () => {
    const doc = makeDoc({
      fxAbs: { id: "fxAbs", type: "file-explorer", props: { title: "/Users/Ford/workspace/docs", entries: [{ path: "a.ts" }] }, children: [] },
      fxRel: { id: "fxRel", type: "file-explorer", props: { title: "codecaine/core/docs-system", entries: [{ path: "a.ts" }] }, children: [] },
      fxHome: { id: "fxHome", type: "file-explorer", props: { title: "~/workspace/app", entries: [{ path: "a.ts" }] }, children: [] },
      fxDot: { id: "fxDot", type: "file-explorer", props: { title: "./packages/docs-model", entries: [{ path: "a.ts" }] }, children: [] },
      fxOk: { id: "fxOk", type: "file-explorer", props: { title: "Docs model refactor slice", entries: [{ path: "a.ts" }] }, children: [] },
      fxSlash1: { id: "fxSlash1", type: "file-explorer", props: { title: "read/write", entries: [{ path: "a.ts" }] }, children: [] },
      fxSlash2: { id: "fxSlash2", type: "file-explorer", props: { title: "before/after", entries: [{ path: "a.ts" }] }, children: [] },
      fxSlash3: { id: "fxSlash3", type: "file-explorer", props: { title: "UI/UX", entries: [{ path: "a.ts" }] }, children: [] },
    });

    const report = runLintRules(doc, { phase: "complete" }, CP16_RULES);
    const byBlock = report.findings.map((f) => `${f.blockId}:${f.ruleId}`).sort();
    expect(byBlock).toEqual([
      "fxAbs:file-explorer.title-is-path",
      "fxDot:file-explorer.title-is-path",
      "fxHome:file-explorer.title-is-path",
      "fxRel:file-explorer.title-is-path",
    ]);
  });

  it("allows framework names and common slash labels in stack badges", () => {
    const doc = makeDoc({
      sLabels: {
        id: "sLabels",
        type: "stack",
        props: {
          nodes: [
            { name: "Runtime", badge: "Node.js", detail: "Bun and Node host" },
            { name: "Web App", badge: "Next.js", detail: "App Router" },
            { name: "Store", badge: "read/write", detail: "Bundle IO" },
            { name: "Bus", badge: "pub/sub", detail: "Live events" },
            { name: "Client", badge: "async/await", detail: "RPC calls" },
            { name: "Protocol", badge: "v2/v3", detail: "Schema negotiation" },
          ],
        },
        children: [],
      },
    });
    const report = runLintRules(doc, { phase: "complete" }, CP16_RULES);
    expect(report.findings).toEqual([]);
  });

  it("supports stable baseline waivers on untouched legacy findings", () => {
    const before = makeDoc({
      fx1: { id: "fx1", type: "file-explorer", props: { title: "packages/docs-model", entries: [{ path: "a.ts" }] }, children: [] },
      p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Before." }], children: [] },
    });
    const after = makeDoc({
      fx1: { id: "fx1", type: "file-explorer", props: { title: "packages/docs-model", entries: [{ path: "a.ts" }] }, children: [] },
      p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "After." }], children: [] },
    });
    const report = runLintRules(after, { phase: "complete", baseline: before }, CP16_RULES);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]!.introduced).toBe(false);
  });
});

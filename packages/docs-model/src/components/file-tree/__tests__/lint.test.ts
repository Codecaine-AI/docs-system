import { describe, expect, test } from "bun:test";
import type { DocDocument } from "../../../doc-schema";
import { runLintRules } from "../../../lint/engine";
import { fileTreeLintRules } from "../lint";

function docWithTree(type: "file-tree" | "file-explorer", props: Record<string, unknown>): DocDocument {
  return {
    schemaVersion: 1,
    id: "ft-doc",
    title: "File Tree Test",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["ft"] },
      ft: { id: "ft", type, props, children: [] },
    },
  };
}

describe("file-tree and file-explorer lint rules (cp9)", () => {
  test("clean file-tree and file-explorer pass with zero findings", () => {
    const tree = docWithTree("file-tree", {
      entries: [
        { path: ".env", note: "Local runtime secrets synced from Infisical" },
        { path: ".github/workflows/ci.yml", note: "Runs typecheck and all Bun test areas" },
        { path: "packages/docs-mcp/", note: "MCP server and tool layer", color: "blue" },
        { path: "packages/docs-mcp/src/gate.ts", note: "Runs rules and tracks tries" },
      ],
    });
    expect(runLintRules(tree, { phase: "complete" }, fileTreeLintRules).findings).toEqual([]);

    const explorer = docWithTree("file-explorer", {
      title: "Envelope refactor",
      entries: [
        { path: "packages/docs-model/src/envelope.ts", note: "Mutation envelope schemas", change: "added" },
        { path: "packages/docs-mcp/src/gate.ts", note: "Consolidated write gate", change: "renamed", from: "packages/docs-mcp/src/check.ts" },
      ],
    });
    expect(runLintRules(explorer, { phase: "complete" }, fileTreeLintRules).findings).toEqual([]);
  });

  test("flags empty entries, bad paths, duplicate paths, rename/from mismatches, and long notes", () => {
    const empty = docWithTree("file-tree", { entries: [] });
    expect(runLintRules(empty, { phase: "complete" }, fileTreeLintRules).findings.map((f) => f.ruleId)).toEqual([
      "file-tree.empty-entries",
    ]);

    const bad = docWithTree("file-explorer", {
      entries: [
        { path: "./src/index.ts", note: "Leading dot-slash." },
        { path: "/abs/path.ts" },
        { path: "src//dup.ts" },
        { path: "src/ a.ts" },
        { path: "C:/repo/win.ts" },
        { path: "src/dir", note: "Without trailing slash" },
        { path: "src/dir/", note: "Collides with src/dir in tree-model" },
        { path: "src/ok.ts", change: "renamed" },
        { path: "src/ok.ts", change: "modified", from: "src/old.ts" },
        { path: "src/bad-from.ts", change: "renamed", from: "./src/old.ts" },
        { path: "src/verbose.ts", note: Array(22).fill("word").join(" ") },
      ],
    });
    const findings = runLintRules(bad, { phase: "complete" }, fileTreeLintRules).findings;
    expect(findings.filter((f) => f.ruleId === "file-tree.path-format")).toHaveLength(5);
    expect(findings.filter((f) => f.ruleId === "file-tree.duplicate-path").map((f) => f.evidence)).toEqual([
      "src/dir",
      "src/ok.ts",
    ]);
    expect(findings.filter((f) => f.ruleId === "file-tree.rename-from").map((f) => f.evidence)).toEqual([
      "missing-from:src/ok.ts",
      "unexpected-from:src/ok.ts",
      "bad-from:src/bad-from.ts<-./src/old.ts",
    ]);
    expect(findings.filter((f) => f.ruleId === "file-tree.note-length").map((f) => f.evidence)).toEqual([
      "src/verbose.ts",
    ]);
  });

  test("stable baseline keys keep legacy tree issues non-blocking across unrelated edits", () => {
    const baseline = docWithTree("file-tree", {
      entries: [
        { path: "./legacy.ts", note: Array(22).fill("legacy").join(" ") },
      ],
    });
    // Insert a clean entry before the legacy entry AND trim the legacy note from 22 -> 20 words (still >18).
    const edited = docWithTree("file-tree", {
      entries: [
        { path: "src/new.ts", note: "Clean new module" },
        { path: "./legacy.ts", note: Array(20).fill("legacy").join(" ") },
      ],
    });
    const findings = runLintRules(edited, { phase: "complete", baseline }, fileTreeLintRules).findings;
    expect(findings.length).toBe(2);
    expect(findings.every((f) => f.introduced === false)).toBe(true);
  });
});

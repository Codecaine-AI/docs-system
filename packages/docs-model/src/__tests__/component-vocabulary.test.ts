import { expect, it } from "bun:test";
import {
  applyOp,
  projectToMarkdown,
  type DocBlockType,
  type DocDocument,
} from "../index";

function documentWith(type: DocBlockType, props: Record<string, unknown>): DocDocument {
  return {
    schemaVersion: 1,
    id: "doc",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["target"] },
      target: { id: "target", type, props, children: [] },
    },
  };
}

it("projects legacy file-tree markers while edits normalize the same entries", () => {
  const doc = documentWith("file-tree", { entries: [
    null,
    { path: "src/", color: "teal", note: "  source files  " },
    { path: "src/lib/a.ts", change: "renamed", from: "  old.ts  " },
    { path: "legacy.ts", change: "toString" },
  ] });

  expect(projectToMarkdown(doc)).toContain(
    "  src/  # source files\n  └── lib/\n>     └── old.ts -> a.ts\nfunction toString() { [native code] } legacy.ts",
  );

  const edit = applyOp(doc, {
    type: "componentAction",
    blockId: "target",
    action: "file-tree.updateEntry",
    params: { path: "src/lib/a.ts", change: null },
  });
  expect(edit.ok && edit.doc.blocks.target.props.entries).toEqual([
    { path: "src/", note: "  source files  ", color: "teal" },
    { path: "src/lib/a.ts", from: "  old.ts  " },
    { path: "legacy.ts" },
  ]);
});

it("preserves omitted operation keys and clears explicit nulls before applying display defaults", () => {
  const params = [{ name: "options", fields: [{ name: "limit", type: "number", required: false }] }];
  const doc = documentWith("interaction-surface", {
    operations: [{ name: "read", kind: "query", params }, null, { name: "legacy", kind: "command" }],
  });
  const omitted = applyOp(doc, {
    type: "componentAction",
    blockId: "target",
    action: "interaction-surface.updateOperation",
    params: { name: "read", patch: {} },
  });
  expect(omitted.ok && omitted.doc.blocks.target.props.operations).toEqual([
    { name: "read", kind: "query", params },
    { name: "legacy" },
  ]);
  if (!omitted.ok) throw new Error("Expected the omitted patch to succeed");

  const cleared = applyOp(omitted.doc, {
    type: "componentAction",
    blockId: "target",
    action: "interaction-surface.updateOperation",
    params: { name: "read", patch: { kind: null, params: null } },
  });
  expect(cleared.ok && cleared.doc.blocks.target.props.operations).toEqual([
    { name: "read" },
    { name: "legacy" },
  ]);
  expect(cleared.ok && projectToMarkdown(cleared.doc)).toContain("[action] read()\n[action] legacy()");
});

it.each([
  ["call-stack", "frames", "call"],
  ["component-tree", "nodes", "hook"],
] as const)("keeps %s branch grammar and rejects invalid change patches", (type, childKey, childKind) => {
  const doc = documentWith(type, { [childKey]: [
    null,
    { text: "ready", kind: "branch", change: "removed", comment: "  condition  ", [childKey]: [
      { text: "start()", kind: childKind, change: "renamed" },
    ] },
  ] });
  expect(projectToMarkdown(doc)).toContain("- ? ready  # condition\n    start()");

  const params = { path: [0], patch: { change: "renamed" } };
  const rejected = applyOp(doc, {
    type: "componentAction", blockId: "target", action: `${type}.updateRow`, params,
  });
  expect(rejected.ok ? [] : rejected.issues.map(({ path }) => path)).toContain("$.params.patch.change");

  const cleared = applyOp(doc, {
    type: "componentAction",
    blockId: "target",
    action: `${type}.updateRow`,
    params: { path: [0], patch: { change: null } },
  });
  expect(cleared.ok && cleared.doc.blocks.target.props[childKey]).toEqual([
    { text: "ready", kind: "branch", comment: "condition", [childKey]: [{ text: "start()", kind: childKind }] },
  ]);
});

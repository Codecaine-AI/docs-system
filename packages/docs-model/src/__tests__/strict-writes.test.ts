"use client";

import { describe, expect, it } from "bun:test";
import { checkStateProps, emptyStateFor } from "../components";
import { buildBlocksDiscovery } from "../discovery";
import { applyOp, applyOps } from "../doc-ops";
import { validateDocDocument, type DocBlockType, type DocDocument } from "../doc-schema";

type Representative = {
  type: DocBlockType;
  props: Record<string, unknown>;
  conformingPatch: Record<string, unknown>;
  wrongPatch: Record<string, unknown>;
  wrongPath: string;
};

const REPRESENTATIVES: Representative[] = [
  {
    type: "heading",
    props: { level: 1 },
    conformingPatch: { level: 2 },
    wrongPatch: { level: "two" },
    wrongPath: "$.op.props.level",
  },
  {
    type: "file-tree",
    props: { entries: [{ path: "src/main.ts" }] },
    conformingPatch: {
      entries: [
        { path: "src/main.ts" },
        { path: "src/index.ts", change: "added" },
      ],
    },
    wrongPatch: { entries: "src/main.ts" },
    wrongPath: "$.op.props.entries",
  },
  {
    type: "code",
    props: { language: "ts" },
    conformingPatch: { annotations: [{ lines: "1", note: "Entry point" }] },
    wrongPatch: { annotations: [{ lines: "1", note: 42 }] },
    wrongPath: "$.op.props.annotations[0].note",
  },
  {
    type: "interaction-surface",
    props: { operations: [] },
    conformingPatch: { operations: [{ name: "open", kind: "action" }] },
    wrongPatch: { operations: [{ name: "open", kind: "command" }] },
    wrongPath: "$.op.props.operations[0].kind",
  },
  {
    type: "structured-table",
    props: { columns: ["Name"], rows: [["Ada"]] },
    conformingPatch: { density: "compact" },
    wrongPatch: { columns: [42] },
    wrongPath: "$.op.props.columns[0]",
  },
  {
    type: "canvas",
    props: { canvasId: "canvas-main" },
    conformingPatch: { view: "architecture" },
    wrongPatch: { canvasId: 42 },
    wrongPath: "$.op.props.canvasId",
  },
  {
    type: "process-outline",
    props: { steps: [{ text: "Draft" }] },
    conformingPatch: {
      steps: [{ text: "Draft" }, { text: "Review", kind: "note" }],
    },
    wrongPatch: { steps: "Draft" },
    wrongPath: "$.op.props.steps",
  },
];

function docWith(type: DocBlockType, props: Record<string, unknown>): DocDocument {
  return {
    schemaVersion: 1,
    id: `doc-${type}`,
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["target"] },
      target: {
        id: "target",
        type,
        props,
        text: [{ insert: "hello" }],
        children: [],
      },
    },
  };
}

function legacyParagraphDoc(): DocDocument {
  return {
    schemaVersion: 1,
    id: "doc-legacy-paragraph",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["target"] },
      target: {
        id: "target",
        type: "paragraph",
        props: { legacy: true },
        text: [{ insert: "hello" }],
        children: [],
      },
    },
  };
}

function expectIssuePath(result: ReturnType<typeof applyOp>, path: string): void {
  expect(result.ok).toBe(false);
  if (result.ok) return;
  expect(result.issues.some((issue) => issue.path === path)).toBe(true);
}

describe("HTML and video authoring and history", () => {
  const cases = [
    {
      type: "html",
      current: { html: "<div>Original</div>", height: 240, allowScripts: false },
      retired: { title: "Original diagram", caption: "Stored caption" },
      edit: { html: "<div>Edited</div>", height: 320 },
      blank: { html: "" },
    },
    {
      type: "video",
      current: { src: "./assets/videos/demo.mp4", caption: "Visible caption" },
      retired: { title: "Original clip" },
      edit: { caption: "Edited caption" },
      blank: {},
    },
  ] as const;

  for (const { type, current, retired, edit, blank } of cases) {
    const stored = { ...current, ...retired };
    const insert = { type: "insertBlock", blockId: "new", parentId: "root", index: 1, blockType: type } as const;
    const update = { type: "updateBlock", blockId: "target" } as const;

    it(`omits retired ${type} fields from blanks and discovery and rejects new values`, () => {
      const schema = buildBlocksDiscovery().components.flatMap((c) => c.types).find((t) => t.type === type)!.state;
      expect(schema.additionalProperties).toBe(false);
      expect(emptyStateFor(type)).toEqual(blank);
      const doc = docWith(type, current);
      const result = applyOp(doc, { ...insert, props: current });
      expect(result.ok && result.doc.blocks.new!.props).toEqual(current);
      for (const field of Object.keys(retired)) {
        expect(schema.properties).not.toHaveProperty(field);
        const path = `$.op.props.${field}`;
        const patch = { [field]: "New value" };
        expectIssuePath(applyOp(doc, { ...insert, props: { ...current, ...patch } }), path);
        expectIssuePath(applyOp(doc, { ...update, props: patch }), path);
        expectIssuePath(applyOp(docWith(type, stored), { ...update, props: patch }), path);
        expectIssuePath(applyOp(docWith(type, { ...stored, [field]: 1 }), { ...update, props: edit }), path);
      }
    });

    it(`preserves stored ${type} fields through edit, replay, deletion and undo`, () => {
      const read = validateDocDocument(JSON.parse(JSON.stringify(docWith(type, stored))));
      if (!read.ok) throw new Error(JSON.stringify(read.issues));
      expect(checkStateProps(type, read.document.blocks.target!.props)).toEqual([]);
      const ops = [{ ...update, props: edit }];
      const applied = applyOps(read.document, ops);
      if (!applied.ok) throw new Error(JSON.stringify(applied.issues));
      expect(applied.doc.blocks.target!.props).toEqual({ ...stored, ...edit });
      const replay = applyOps(read.document, JSON.parse(JSON.stringify(ops)));
      expect(replay.ok && replay.doc).toEqual(applied.doc);
      const fullEdit = applyOp(read.document, { ...update, props: { ...stored, ...edit } });
      expect(fullEdit.ok && fullEdit.doc).toEqual(applied.doc);
      const undone = applyOps(applied.doc, applied.inverse);
      expect(undone.ok && undone.doc).toEqual(read.document);

      const removed = applyOp(applied.doc, { type: "deleteBlock", blockId: "target" });
      if (!removed.ok) throw new Error(JSON.stringify(removed.issues));
      expectIssuePath(applyOps(removed.doc, removed.inverse), "$.op.props.title");
      const restored = applyOps(removed.doc, JSON.parse(JSON.stringify(removed.inverse)), undefined, { storedProps: true });
      expect(restored.ok && restored.doc).toEqual(applied.doc);
    });

    it(`restores explicitly removed ${type} metadata only during undo`, () => {
      const original = docWith(type, stored);
      const props = Object.fromEntries(Object.keys(retired).map((key) => [key, null]));
      const cleaned = applyOp(original, { ...update, props });
      if (!cleaned.ok) throw new Error(JSON.stringify(cleaned.issues));
      expect(cleaned.doc.blocks.target!.props).toEqual(current);
      expectIssuePath(applyOps(cleaned.doc, cleaned.inverse), "$.op.props.title");
      const undone = applyOps(cleaned.doc, cleaned.inverse, undefined, { storedProps: true });
      expect(undone.ok && undone.doc).toEqual(original);
    });

    it(`checks pasted ${type} fields before accepting them under a fresh block id`, () => {
      const doc = docWith(type, current);
      const paste = (props: Record<string, unknown>) =>
        applyOp(doc, { ...insert, props }, undefined, { storedProps: true });
      const saved = paste(stored);
      expect(saved.ok && saved.doc.blocks.new!.props).toEqual(stored);
      for (const key of Object.keys(retired)) {
        for (const value of [null, 1, {}, []]) {
          expectIssuePath(paste({ ...stored, [key]: value }), `$.op.props.${key}`);
        }
      }
      expectIssuePath(paste({ ...stored, stray: true }), "$.op.props.stray");
    });

    it(`rejects unknown properties on new and stored ${type} blocks`, () => {
      const doc = docWith(type, stored);
      const unknown = { stray: "unexpected" };
      const path = "$.op.props.stray";
      expectIssuePath(applyOp(doc, { ...insert, props: { ...current, ...unknown } }), path);
      expectIssuePath(applyOp(doc, { ...update, props: unknown }), path);
      expectIssuePath(applyOp(docWith(type, { ...stored, ...unknown }), { ...update, props: edit }), path);
    });
  }

  it("keeps markup, height and script limits on stored HTML", () => {
    const props = { html: "<p>Saved</p>", title: "Saved", caption: "Detail" };
    for (const patch of [{ height: 119 }, { height: 2001 }, { allowScripts: "true" }, { html: "a".repeat(1048577) }, { html: null }]) {
      expectIssuePath(applyOp(docWith("html", props), {
        type: "updateBlock", blockId: "target", props: patch,
      }), `$.op.props.${Object.keys(patch)[0]}`);
    }
  });
});

describe("strict component-state writes", () => {
  for (const representative of REPRESENTATIVES) {
    describe(representative.type, () => {
      it("accepts a conforming updateBlock props patch", () => {
        const result = applyOp(docWith(representative.type, representative.props), {
          type: "updateBlock",
          blockId: "target",
          props: representative.conformingPatch,
        });
        expect(result.ok).toBe(true);
      });

      it.each([
        ["rejects an unknown prop at $.op.props.<key>", () => {
          const result = applyOp(docWith(representative.type, representative.props), {
            type: "updateBlock",
            blockId: "target",
            props: { unexpected: true },
          });
          expectIssuePath(result, "$.op.props.unexpected");
        }],
        ["rejects a wrong-typed known prop", () => {
          const result = applyOp(docWith(representative.type, representative.props), {
            type: "updateBlock",
            blockId: "target",
            props: representative.wrongPatch,
          });
          expectIssuePath(result, representative.wrongPath);
        }],
      ])("%s", (_title: string, run: () => void | Promise<void>) => run());
    });
  }

  it("accepts a conforming insertBlock", () => {
    const doc = docWith("heading", { level: 1 });
    const result = applyOp(doc, {
      type: "insertBlock",
      blockId: "canvas-new",
      parentId: "root",
      index: 1,
      blockType: "canvas",
      props: { canvasId: "canvas-new", title: "New canvas" },
    });
    expect(result.ok).toBe(true);
  });

  it("rejects a stray insertBlock prop without half-applying", () => {
    const doc = docWith("heading", { level: 1 });
    const before = structuredClone(doc);
    const result = applyOp(doc, {
      type: "insertBlock",
      blockId: "canvas-new",
      parentId: "root",
      index: 1,
      blockType: "canvas",
      props: { canvasId: "canvas-new", zoom: 3 },
    });
    expectIssuePath(result, "$.op.props.zoom");
    expect(doc).toEqual(before);
    expect(doc.blocks["canvas-new"]).toBeUndefined();
    expect(doc.blocks.root!.children).toEqual(["target"]);
  });

  it("forwards the validation option through componentAction's updateBlock", () => {
    const original = docWith("file-tree", { entries: [], legacy: true });
    const op = {
      type: "componentAction" as const,
      blockId: "target",
      action: "file-tree.addEntry",
      params: { path: "src/index.ts", change: "added" },
    };

    expectIssuePath(applyOp(original, op), "$.op.props.legacy");

    const exempt = applyOp(original, op, undefined, { validateProps: false });
    expect(exempt.ok).toBe(true);
    if (!exempt.ok) return;
    expect(exempt.doc.blocks.target!.props).toEqual({
      entries: [{ path: "src/index.ts", change: "added" }],
      legacy: true,
    });
  });

  it("keeps componentAction parameter failures at $.params.*", () => {
    const result = applyOp(docWith("file-tree", { entries: [] }), {
      type: "componentAction",
      blockId: "target",
      action: "file-tree.addEntry",
      params: { path: 42 },
    });
    expectIssuePath(result, "$.params.path");
  });

  it("refuses to apply a forwarded canvas action as a doc op", () => {
    const result = applyOp(docWith("canvas", { canvasId: "canvas-main" }), {
      type: "componentAction",
      blockId: "target",
      action: "canvas.addObject",
      params: {
        object: {
          id: "agent-draft",
          type: "process",
          label: "Draft response",
          geometry: { x: 440, y: 176, width: 192, height: 88 },
        },
      },
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toContainEqual({
      path: "$.op.action",
      message:
        'Action "canvas.addObject" is handled by the canvas authority and cannot be applied as a doc op.',
    });
  });

  it("rejects a text-only update when the existing props are nonconforming", () => {
    const result = applyOp(docWith("heading", { level: 1, legacy: true }), {
      type: "updateBlock",
      blockId: "target",
      text: [{ insert: "rewritten" }],
    });
    expectIssuePath(result, "$.op.props.legacy");
  });

  it("does not validate splitBlock or mergeBlocks copies of legacy props", () => {
    const splitDoc = docWith("paragraph", { legacy: true });
    const split = applyOp(
      splitDoc,
      { type: "splitBlock", blockId: "target", offset: 2 },
      () => "tail",
    );
    expect(split.ok).toBe(true);
    if (split.ok) expect(split.doc.blocks.tail!.props).toEqual({ legacy: true });

    const mergeDoc = docWith("paragraph", { legacy: true });
    mergeDoc.blocks.root!.children.push("second");
    mergeDoc.blocks.second = {
      id: "second",
      type: "paragraph",
      props: {},
      text: [{ insert: "world" }],
      children: [],
    };
    const merged = applyOp(
      mergeDoc,
      { type: "mergeBlocks", blockIds: ["target", "second"] },
      () => "merged",
    );
    expect(merged.ok).toBe(true);
    if (merged.ok) expect(merged.doc.blocks.merged!.props).toEqual({ legacy: true });
  });

  it("restores the exact original document with a valid updateBlock inverse", () => {
    const original = docWith("heading", { level: 1 });
    const updated = applyOp(original, {
      type: "updateBlock",
      blockId: "target",
      props: { level: 3 },
      text: [{ insert: "updated" }],
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok) return;

    const undone = applyOps(updated.doc, updated.inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expect(undone.doc).toEqual(original);
  });

  it("removes a prop set to null, and undo restores a stored legacy null", () => {
    const original = docWith("heading", { level: 2, legacy: null });
    const updated = applyOps(original, [{ type: "updateBlock", blockId: "target", props: { level: null, legacy: null } }]);
    expect(updated.ok && updated.doc.blocks.target!.props).toEqual({});
    const undone = updated.ok && applyOps(updated.doc, updated.inverse, undefined, { validateProps: false });
    expect(undone && undone.ok && undone.doc).toEqual(original);
  });

  describe("legacy props during inverse replay", () => {
    function expectUndoOnlyExemption(
      original: DocDocument,
      forward: ReturnType<typeof applyOps>,
    ): void {
      expect(forward.ok).toBe(true);
      if (!forward.ok) return;

      const restored = applyOps(forward.doc, forward.inverse, undefined, {
        validateProps: false,
      });
      expect(restored.ok).toBe(true);
      if (restored.ok) expect(restored.doc).toEqual(original);

      const strictReplay = applyOps(forward.doc, forward.inverse);
      expectIssuePath(strictReplay, "$.op.props.legacy");
    }

    it("restores a deleted legacy-prop subtree only during exempt inverse replay", () => {
      const original = legacyParagraphDoc();
      original.blocks.target!.children.push("nested");
      original.blocks.nested = {
        id: "nested",
        type: "paragraph",
        props: {},
        text: [{ insert: "child" }],
        children: [],
      };

      const forward = applyOps(original, [
        { type: "deleteBlock", blockId: "target", mode: "subtree" },
      ]);

      expectUndoOnlyExemption(original, forward);
    });

    it("restores a split legacy-prop block only during exempt inverse replay", () => {
      const original = legacyParagraphDoc();
      const forward = applyOps(
        original,
        [{ type: "splitBlock", blockId: "target", offset: 2 }],
        () => "tail",
      );

      expectUndoOnlyExemption(original, forward);
    });

    it("restores merged legacy-prop blocks only during exempt inverse replay", () => {
      const original = legacyParagraphDoc();
      original.blocks.root!.children.push("second");
      original.blocks.second = {
        id: "second",
        type: "paragraph",
        props: {},
        text: [{ insert: "world" }],
        children: [],
      };
      const forward = applyOps(
        original,
        [{ type: "mergeBlocks", blockIds: ["target", "second"] }],
        () => "merged",
      );

      expectUndoOnlyExemption(original, forward);
    });

    it("restores a cleaned-up legacy prop only during exempt inverse replay", () => {
      const original = legacyParagraphDoc();
      const forward = applyOps(original, [
        { type: "updateBlock", blockId: "target", props: { legacy: undefined } },
      ]);

      expectUndoOnlyExemption(original, forward);
    });
  });
});

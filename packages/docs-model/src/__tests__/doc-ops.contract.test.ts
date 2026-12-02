/**
 * §8.3 id-stability contract tests — SYSTEM GUARDRAIL.
 *
 * Annotations, agent patches, container views, and cross-doc links all anchor
 * to stable block ids. These tests lock the op vocabulary's invariants:
 *   1. updateBlock preserves the id (annotation targets stay valid),
 *   2. split/merge mint fresh non-colliding ids and never reuse any existing
 *      or previously-seen id,
 *   3. deleteBlock leaves annotation targets resolvable as "removed" via
 *      detectDanglingTargets (not a crash, not re-anchoring),
 *   4. applyOp then inverse == exact original doc for EVERY op type.
 *
 * Do not weaken these assertions; downstream milestones (M3 undo units,
 * Plannotator annotations, backlinks) depend on them.
 */
import { describe, expect, it } from "bun:test";
import type { AnnotationsDocument } from "../annotations-schema";
import { detectDanglingTargets } from "../annotations-schema";
import type { DocOp } from "../doc-ops";
import { applyOp, applyOps } from "../doc-ops";
import type { DocBlock, DocDocument } from "../doc-schema";
import { serializeDocDocument, validateDocDocument } from "../doc-schema";
import type { DocBlockType } from "../doc-schema";

// From strict-writes.test.ts, for a case carried here.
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

function block(id: string, overrides: Partial<DocBlock> = {}): DocBlock {
  return {
    id,
    type: "paragraph",
    props: {},
    children: [],
    ...overrides,
  };
}

/**
 * root
 * ├─ h1        (heading, level 1)
 * ├─ p1        (paragraph, mixed marks)
 * ├─ p2        (paragraph)
 * ├─ list      (list-item)
 * │   ├─ li1   (list-item)
 * │   └─ li2   (list-item)
 * └─ note      (callout)
 */
function baseDoc(): DocDocument {
  return {
    schemaVersion: 1,
    id: "doc-contract",
    root: "root",
    blocks: {
      root: block("root", { children: ["h1", "p1", "p2", "list", "note"] }),
      h1: block("h1", { type: "heading", props: { level: 1 }, text: [{ insert: "Title" }] }),
      p1: block("p1", {
        text: [
          { insert: "Hello " },
          { insert: "bold", attributes: { bold: true } },
          { insert: " world" },
        ],
      }),
      p2: block("p2", { text: [{ insert: "Second paragraph" }] }),
      list: block("list", { type: "list-item", text: [{ insert: "List head" }], children: ["li1", "li2"] }),
      li1: block("li1", { type: "list-item", text: [{ insert: "One" }] }),
      li2: block("li2", { type: "list-item", text: [{ insert: "Two" }] }),
      note: block("note", { type: "callout", text: [{ insert: "A note" }] }),
    },
  };
}

function makeIdFactory(prefix = "fresh"): () => string {
  let counter = 0;
  return () => {
    counter += 1;
    return `${prefix}-${counter}`;
  };
}

function mustApply(doc: DocDocument, op: DocOp, idFactory?: () => string) {
  const result = applyOp(doc, op, idFactory);
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result;
}

/** Structural equality via the deterministic serializer — byte-for-byte. */
function expectSameDoc(actual: DocDocument, expected: DocDocument) {
  expect(serializeDocDocument(actual)).toBe(serializeDocDocument(expected));
  expect(actual).toEqual(expected);
}

describe("contract 1 — updateBlock preserves the block id", () => {
  it("keeps the id across props and text updates so annotation targets stay valid", () => {
    const doc = baseDoc();
    const { doc: updated } = mustApply(doc, {
      type: "updateBlock",
      blockId: "h1",
      props: { level: 2 },
      text: [{ insert: "Rewritten" }],
    });

    expect(updated.blocks.h1).toBeDefined();
    expect(updated.blocks.h1!.id).toBe("h1");
    expect(updated.blocks.h1!.props).toEqual({ level: 2 });
    expect(updated.blocks.h1!.text).toEqual([{ insert: "Rewritten" }]);
    // Same set of ids before and after — update never mints or drops ids.
    expect(Object.keys(updated.blocks).sort()).toEqual(Object.keys(doc.blocks).sort());

    // A block-target annotation on h1 still resolves (not dangling).
    const annotations: AnnotationsDocument = {
      schemaVersion: 1,
      annotations: [
        {
          id: "cm_h1",
          target: { kind: "block", blockId: "h1" },
          body: "anchor me",
          intent: "note",
          author: "user",
          status: "open",
          createdAt: "2026-07-03T00:00:00Z",
        },
      ],
    };
    expect(detectDanglingTargets(annotations, updated, {})).toEqual([]);
  });
});

describe("contract 2 — split/merge mint fresh, never-reused ids", () => {
  it("splitBlock keeps the original id and mints a fresh id for the tail", () => {
    const doc = baseDoc();
    const { doc: split } = mustApply(
      doc,
      { type: "splitBlock", blockId: "p1", offset: 6 },
      makeIdFactory(),
    );

    expect(split.blocks.p1).toBeDefined();
    expect(split.blocks.p1!.id).toBe("p1");
    const newIds = Object.keys(split.blocks).filter((id) => !(id in doc.blocks));
    expect(newIds).toHaveLength(1);
    const [newId] = newIds;
    expect(newId).not.toBe("p1");
    expect(split.blocks[newId!]!.text).toEqual([
      { insert: "bold", attributes: { bold: true } },
      { insert: " world" },
    ]);
    expect(split.blocks.p1!.text).toEqual([{ insert: "Hello " }]);
    // Tail is inserted directly after the original.
    expect(split.blocks.root!.children).toEqual(["h1", "p1", newId!, "p2", "list", "note"]);
    // The split document is still schema-valid.
    expect(validateDocDocument(split).ok).toBe(true);
  });

  it("splitBlock refuses to use a colliding id from a careless factory", () => {
    const doc = baseDoc();
    // Factory first offers every existing id, then a fresh one.
    const existing = [...Object.keys(doc.blocks)];
    let calls = 0;
    const collidingFactory = () => {
      const value = calls < existing.length ? existing[calls]! : "actually-fresh";
      calls += 1;
      return value;
    };
    const { doc: split } = mustApply(
      doc,
      { type: "splitBlock", blockId: "p2", offset: 6 },
      collidingFactory,
    );
    const newIds = Object.keys(split.blocks).filter((id) => !(id in doc.blocks));
    expect(newIds).toEqual(["actually-fresh"]);
  });

  it("mergeBlocks mints a fresh id and never reuses the merged ids", () => {
    const doc = baseDoc();
    const { doc: merged } = mustApply(
      doc,
      { type: "mergeBlocks", blockIds: ["p1", "p2"] },
      makeIdFactory("merged"),
    );

    expect(merged.blocks.p1).toBeUndefined();
    expect(merged.blocks.p2).toBeUndefined();
    const newIds = Object.keys(merged.blocks).filter((id) => !(id in doc.blocks));
    expect(newIds).toHaveLength(1);
    const [mergedId] = newIds;
    expect(["p1", "p2"]).not.toContain(mergedId);
    expect(merged.blocks[mergedId!]!.text).toEqual([
      { insert: "Hello " },
      { insert: "bold", attributes: { bold: true } },
      { insert: " world" },
      { insert: "Second paragraph" },
    ]);
    expect(merged.blocks.root!.children).toEqual(["h1", mergedId!, "list", "note"]);
    expect(validateDocDocument(merged).ok).toBe(true);
  });

  it("split then merge across a history never resurrects a previously-seen id", () => {
    const seen = new Set<string>(Object.keys(baseDoc().blocks));
    let doc = baseDoc();
    const idFactory = makeIdFactory("gen");

    // Split p1, merge the halves, split again, merge again — every minted id
    // must be new against EVERYTHING ever seen, including deleted ids.
    for (let round = 0; round < 3; round += 1) {
      const splitResult = mustApply(doc, { type: "splitBlock", blockId: "p1", offset: 3 }, idFactory);
      const tailId = Object.keys(splitResult.doc.blocks).find((id) => !(id in doc.blocks)) as string;
      expect(seen.has(tailId)).toBe(false);
      seen.add(tailId);
      doc = splitResult.doc;

      const mergeResult = mustApply(doc, { type: "mergeBlocks", blockIds: ["p1", tailId] }, idFactory);
      const mergedId = Object.keys(mergeResult.doc.blocks).find((id) => !(id in doc.blocks)) as string;
      expect(seen.has(mergedId)).toBe(false);
      seen.add(mergedId);
      doc = mergeResult.doc;

      // Restore the p1 id for the next round via the inverse (undo), which is
      // the ONLY legitimate way an old id comes back.
      const undo = applyOps(doc, mergeResult.inverse, idFactory);
      expect(undo.ok).toBe(true);
      if (!undo.ok) throw new Error("undo failed");
      doc = undo.doc;
    }
  });
});

describe("contract 3 — deleteBlock leaves annotation targets detectable as removed", () => {
  const annotationsOn = (blockId: string): AnnotationsDocument => ({
    schemaVersion: 1,
    annotations: [
      {
        id: `cm_${blockId}`,
        target: { kind: "block", blockId },
        body: "anchored",
        intent: "note",
        author: "user",
        status: "open",
        createdAt: "2026-07-03T00:00:00Z",
      },
    ],
  });

  it("subtree delete: targets on the block AND its descendants become dangling, not crashes", () => {
    const doc = baseDoc();
    const { doc: deleted } = mustApply(doc, { type: "deleteBlock", blockId: "list", mode: "subtree" });

    for (const targetId of ["list", "li1", "li2"]) {
      const dangling = detectDanglingTargets(annotationsOn(targetId), deleted, {});
      expect(dangling).toHaveLength(1);
      expect(dangling[0]!.annotationId).toBe(`cm_${targetId}`);
      expect(dangling[0]!.reason).toContain(targetId);
    }
    // Untouched targets do NOT get re-anchored or flagged.
    expect(detectDanglingTargets(annotationsOn("p1"), deleted, {})).toEqual([]);
    expect(validateDocDocument(deleted).ok).toBe(true);
  });

  it("reparent delete: the deleted block dangles, its surviving children do not", () => {
    const doc = baseDoc();
    const { doc: deleted } = mustApply(doc, { type: "deleteBlock", blockId: "list", mode: "reparent" });

    expect(detectDanglingTargets(annotationsOn("list"), deleted, {})).toHaveLength(1);
    expect(detectDanglingTargets(annotationsOn("li1"), deleted, {})).toEqual([]);
    expect(detectDanglingTargets(annotationsOn("li2"), deleted, {})).toEqual([]);
    // Children were spliced into the grandparent at the deleted slot.
    expect(deleted.blocks.root!.children).toEqual(["h1", "p1", "p2", "li1", "li2", "note"]);
    expect(validateDocDocument(deleted).ok).toBe(true);
  });
});

describe("contract 4 — applyOp then inverse restores the exact original doc", () => {
  function roundTrip(op: DocOp, doc: DocDocument = baseDoc(), idFactory = makeIdFactory()) {
    const applied = mustApply(doc, op, idFactory);
    // The forward result must itself be schema-valid.
    expect(validateDocDocument(applied.doc).ok).toBe(true);
    const undone = applyOps(applied.doc, applied.inverse, idFactory);
    expect(undone.ok).toBe(true);
    if (!undone.ok) throw new Error(JSON.stringify(undone.issues));
    expectSameDoc(undone.doc, doc);
    return applied;
  }

  it("insertBlock", () => {
    roundTrip({
      type: "insertBlock",
      blockId: "p-new",
      parentId: "root",
      index: 2,
      blockType: "callout",
      props: { tone: "info" },
      text: [{ insert: "Inserted" }],
    });
  });

  it("updateBlock (props merge, prop removal, and text replacement)", () => {
    const calloutDoc = baseDoc();
    calloutDoc.blocks.p1 = {
      ...calloutDoc.blocks.p1!,
      type: "callout",
      props: { title: "keep" },
    };
    roundTrip(
      {
        type: "updateBlock",
        blockId: "p1",
        props: { title: undefined, kind: "aside" },
        text: [{ insert: "different" }],
      },
      calloutDoc,
    );
    roundTrip({ type: "updateBlock", blockId: "p1", text: null });
    roundTrip({ type: "updateBlock", blockId: "h1", props: { level: 2 } });
  });

  it("deleteBlock subtree (multi-level subtree fully restored, ids intact)", () => {
    const applied = roundTrip({ type: "deleteBlock", blockId: "list", mode: "subtree" });
    // Inverse must restore the ORIGINAL ids, not minted ones.
    const inverseIds = applied.inverse
      .filter((op): op is Extract<DocOp, { type: "insertBlock" }> => op.type === "insertBlock")
      .map((op) => op.blockId);
    expect(inverseIds.sort()).toEqual(["li1", "li2", "list"]);
  });

  it("deleteBlock reparent", () => {
    roundTrip({ type: "deleteBlock", blockId: "list", mode: "reparent" });
  });

  it("moveBlock (across parents and within a parent)", () => {
    roundTrip({ type: "moveBlock", blockId: "li1", toParentId: "root", toIndex: 0 });
    roundTrip({ type: "moveBlock", blockId: "p1", toParentId: "root", toIndex: 3 });
    roundTrip({ type: "moveBlock", blockId: "p2", toParentId: "list", toIndex: 1 });
  });

  it("splitBlock (mid-span, span boundary, and edge offsets)", () => {
    roundTrip({ type: "splitBlock", blockId: "p1", offset: 8 });
    roundTrip({ type: "splitBlock", blockId: "p1", offset: 6 });
    roundTrip({ type: "splitBlock", blockId: "p1", offset: 0 });
    roundTrip({ type: "splitBlock", blockId: "p2", offset: 16 });
  });

  it("mergeBlocks (two blocks, three blocks, and blocks with children)", () => {
    roundTrip({ type: "mergeBlocks", blockIds: ["p1", "p2"] });
    roundTrip({ type: "mergeBlocks", blockIds: ["p1", "p2", "list"] });
    roundTrip({ type: "mergeBlocks", blockIds: ["list", "note"] });
  });

  it("applyOps composes inverses in reverse order for multi-op undo units", () => {
    const doc = baseDoc();
    const idFactory = makeIdFactory("unit");
    const result = applyOps(
      doc,
      [
        { type: "moveBlock", blockId: "note", toParentId: "list", toIndex: 0 },
        { type: "updateBlock", blockId: "note", text: [{ insert: "moved" }] },
        { type: "splitBlock", blockId: "p2", offset: 6 },
        { type: "deleteBlock", blockId: "h1", mode: "subtree" },
      ],
      idFactory,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const undone = applyOps(result.doc, result.inverse, idFactory);
    expect(undone.ok).toBe(true);
    if (!undone.ok) return;
    expectSameDoc(undone.doc, doc);
  });
});

describe("pre-apply validation — ops that would break invariants are rejected", () => {
  it.each([
    ["rejects inserting with an existing id", () => {
      const result = applyOp(baseDoc(), {
        type: "insertBlock",
        blockId: "p1",
        parentId: "root",
        index: 0,
        blockType: "paragraph",
        props: {},
      });
      expect(result.ok).toBe(false);
    }],
    ["rejects inserting under a missing parent (dangle)", () => {
      const result = applyOp(baseDoc(), {
        type: "insertBlock",
        blockId: "b-new",
        parentId: "ghost",
        index: 0,
        blockType: "paragraph",
        props: {},
      });
      expect(result.ok).toBe(false);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("rejects moving a block into its own subtree (cycle)", () => {
    const result = applyOp(baseDoc(), { type: "moveBlock", blockId: "list", toParentId: "li1", toIndex: 0 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]!.message).toContain("cycle");
  });

  it("rejects deleting or moving the root (orphan everything)", () => {
    expect(applyOp(baseDoc(), { type: "deleteBlock", blockId: "root" }).ok).toBe(false);
    expect(applyOp(baseDoc(), { type: "moveBlock", blockId: "root", toParentId: "list", toIndex: 0 }).ok).toBe(false);
  });

  it("rejects out-of-range indexes and offsets", () => {
    expect(
      applyOp(baseDoc(), {
        type: "insertBlock",
        blockId: "b-new",
        parentId: "root",
        index: 99,
        blockType: "paragraph",
        props: {},
      }).ok,
    ).toBe(false);
    expect(applyOp(baseDoc(), { type: "splitBlock", blockId: "p2", offset: 999 }, makeIdFactory()).ok).toBe(false);
  });

  it("rejects merging non-contiguous or non-sibling blocks", () => {
    expect(applyOp(baseDoc(), { type: "mergeBlocks", blockIds: ["p1", "note"] }, makeIdFactory()).ok).toBe(false);
    expect(applyOp(baseDoc(), { type: "mergeBlocks", blockIds: ["p1", "li1"] }, makeIdFactory()).ok).toBe(false);
    expect(applyOp(baseDoc(), { type: "mergeBlocks", blockIds: ["p2", "p1"] }, makeIdFactory()).ok).toBe(false);
    expect(applyOp(baseDoc(), { type: "mergeBlocks", blockIds: ["p1"] }, makeIdFactory()).ok).toBe(false);
  });

  it("never mutates the input document, even on success", () => {
    const doc = baseDoc();
    const snapshot = serializeDocDocument(doc);
    mustApply(doc, { type: "updateBlock", blockId: "h1", props: { level: 2 } });
    mustApply(doc, { type: "deleteBlock", blockId: "list" });
    mustApply(doc, { type: "splitBlock", blockId: "p1", offset: 2 }, makeIdFactory());
    expect(serializeDocDocument(doc)).toBe(snapshot);
  });
});

describe("componentAction op — typed actions through the kernel", () => {
  function objectDoc(): DocDocument {
    return {
      schemaVersion: 1,
      id: "doc-actions",
      root: "root",
      blocks: {
        root: block("root", { children: ["tree", "table", "p"] }),
        tree: block("tree", {
          type: "file-tree",
          props: {
            entries: [
              { path: "src/a.ts", note: "alpha", change: "added" },
              { path: "src/b.ts" },
            ],
          },
        }),
        table: block("table", {
          type: "structured-table",
          props: { columns: ["Name", "Value"], rows: [["answer", "42"]] },
        }),
        p: block("p", { text: [{ insert: "prose" }] }),
      },
    };
  }

  it.each([
    ["applies the action's props patch and returns an updateBlock inverse", () => {
      const doc = objectDoc();
      const { doc: next, inverse } = mustApply(doc, {
        type: "componentAction",
        blockId: "tree",
        action: "file-tree.addEntry",
        params: { path: "src/c.ts", change: "added" },
      });
      expect(next.blocks.tree!.props.entries).toEqual([
        { path: "src/a.ts", note: "alpha", change: "added" },
        { path: "src/b.ts" },
        { path: "src/c.ts", change: "added" },
      ]);
      // The action executes through the existing updateBlock path: the inverse
      // is the usual updateBlock props patch, and the block id is preserved.
      expect(inverse).toHaveLength(1);
      expect(inverse[0]!.type).toBe("updateBlock");
      expect(next.blocks.tree!.id).toBe("tree");
    }],
    ["runs a valid componentAction through strict updateBlock validation", () => {
      const result = applyOp(docWith("file-tree", { entries: [{ path: "src/main.ts" }] }), {
        type: "componentAction",
        blockId: "target",
        action: "file-tree.addEntry",
        params: { path: "src/index.ts", change: "added" },
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.doc.blocks.target!.props.entries).toEqual([
        { path: "src/main.ts" },
        { path: "src/index.ts", change: "added" },
      ]);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("applyOps then inverse restores the exact original doc", () => {
    const doc = objectDoc();
    const result = applyOps(doc, [
      {
        type: "componentAction",
        blockId: "tree",
        action: "file-tree.updateEntry",
        params: { path: "src/b.ts", newPath: "src/b2.ts", change: "renamed", from: "src/b.ts" },
      },
      {
        type: "componentAction",
        blockId: "table",
        action: "structured-table.addColumn",
        params: { name: "Notes", fill: "-" },
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.doc.blocks.table!.props.columns).toEqual(["Name", "Value", "Notes"]);
    expect(result.doc.blocks.table!.props.rows).toEqual([["answer", "42", "-"]]);
    expect((result.doc.blocks.tree!.props.entries as Array<{ path: string }>)[1]!.path).toBe("src/b2.ts");

    const undone = applyOps(result.doc, result.inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) throw new Error(JSON.stringify(undone.issues));
    expectSameDoc(undone.doc, doc);
  });

  it("addresses literal dotted fields and preserves the meaning of existing nested paths", () => {
    const doc = docWith("state-shape", {
      fields: [
        { name: "env", fields: [{ name: "mode" }] },
        { name: "env.mode" },
        { name: "request.v2", fields: [{ name: "trace.id" }] },
      ],
    });
    const legacy = mustApply(doc, {
      type: "componentAction", blockId: "target", action: "state-shape.updateField",
      params: { path: "env.mode", patch: { type: "string" } },
    }).doc;
    const updated = applyOp(legacy, {
      type: "componentAction", blockId: "target", action: "state-shape.updateField",
      params: { path: "request.v2.trace.id", patch: { type: "string" } },
    });
    if (!updated.ok) throw new Error(JSON.stringify(updated.issues));
    expect(updated.doc.blocks.target!.props.fields).toEqual([
      { name: "env", fields: [{ name: "mode", type: "string" }] },
      { name: "env.mode" },
      { name: "request.v2", fields: [{ name: "trace.id", type: "string" }] },
    ]);

    const added = mustApply(updated.doc, {
      type: "componentAction", blockId: "target", action: "state-shape.addField",
      params: { path: "request.v2", field: { name: "client.id" } },
    }).doc;
    const removed = mustApply(added, {
      type: "componentAction", blockId: "target", action: "state-shape.removeField",
      params: { path: "request.v2.trace.id" },
    }).doc;
    expect(removed.blocks.target!.props.fields).toEqual([
      { name: "env", fields: [{ name: "mode", type: "string" }] },
      { name: "env.mode" },
      { name: "request.v2", fields: [{ name: "client.id" }] },
    ]);
  });

  it("applies an action's text result through updateBlock, and undo restores the original text", () => {
    const doc = objectDoc();
    doc.blocks.root = { ...doc.blocks.root!, children: [...doc.blocks.root!.children, "pseudo"] };
    doc.blocks.pseudo = block("pseudo", {
      type: "pseudocode",
      props: { diff: true },
      text: [{ insert: " keep()\n-old()" }],
    });
    const result = applyOps(doc, [
      {
        type: "componentAction",
        blockId: "pseudo",
        action: "pseudocode.insertLine",
        params: { index: 2, text: "new()", marker: "+" },
      },
      {
        type: "componentAction",
        blockId: "pseudo",
        action: "pseudocode.setLines",
        params: { lines: [{ text: "only()" }], diff: false },
      },
    ]);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(JSON.stringify(result.issues));
    expect(result.doc.blocks.pseudo!.text).toEqual([{ insert: "only()" }]);
    expect(result.doc.blocks.pseudo!.props).toEqual({});
    expect(result.inverse.every((op) => op.type === "updateBlock" && op.text !== undefined)).toBe(true);

    const undone = applyOps(result.doc, result.inverse);
    expect(undone.ok).toBe(true);
    if (!undone.ok) throw new Error(JSON.stringify(undone.issues));
    expect(undone.doc.blocks.pseudo!.text).toEqual([{ insert: " keep()\n-old()" }]);
    expectSameDoc(undone.doc, doc);
  });

  it('rejects the retired "blockAction" op type as unknown (clean break, no aliasing)', () => {
    const result = applyOp(objectDoc(), {
      type: "blockAction",
      blockId: "tree",
      action: "file-tree.addEntry",
      params: { path: "src/c.ts", change: "added" },
    } as unknown as DocOp);
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.issues[0]!.path).toBe("$.op.type");
    expect(result.issues[0]!.message).toBe("Unknown doc op type: blockAction");
  });

  it("fails on an unknown action", () => {
    const result = applyOp(objectDoc(), {
      type: "componentAction",
      blockId: "tree",
      action: "file-tree.nope",
      params: {},
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.issues[0]!.path).toBe("$.op.action");
  });

  it("fails when the target block is missing", () => {
    const result = applyOp(objectDoc(), {
      type: "componentAction",
      blockId: "ghost",
      action: "file-tree.addEntry",
      params: { path: "x.ts" },
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.issues[0]!.path).toBe("$.op.blockId");
  });

  it("fails when the block's type does not match the action's blockType", () => {
    const result = applyOp(objectDoc(), {
      type: "componentAction",
      blockId: "p",
      action: "file-tree.addEntry",
      params: { path: "x.ts" },
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.issues[0]!.path).toBe("$.op.blockId");
    expect(result.issues[0]!.message).toContain('"file-tree"');
  });

  it("propagates the action's own param validation issues", () => {
    const result = applyOp(objectDoc(), {
      type: "componentAction",
      blockId: "tree",
      action: "file-tree.addEntry",
      params: { path: "src/a.ts" },
    });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected failure");
    expect(result.issues[0]!.path).toBe("$.params.path");
  });

  it("never mutates the input document", () => {
    const doc = objectDoc();
    const snapshot = serializeDocDocument(doc);
    mustApply(doc, {
      type: "componentAction",
      blockId: "table",
      action: "structured-table.updateCell",
      params: { rowIndex: 0, column: "Value", value: "43" },
    });
    expect(serializeDocDocument(doc)).toBe(snapshot);
  });
});

import { describe, expect, it } from "bun:test";
import sampleDoc from "@codecaine-ai/docs-model/fixtures/sample.doc.json";
import { validateDocDocument, type DeltaSpan, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { applyOps } from "@codecaine-ai/docs-model/doc-ops";
import { docToPM, pmToDoc, diffToOps, type PMNode } from "../core/convert";

function loadFixture(): DocDocument {
  const result = validateDocDocument(sampleDoc);
  if (!result.ok) throw new Error(JSON.stringify(result.issues, null, 2));
  return result.document;
}

// docWith and ids come with the span round-trip case carried from convert-span-roundtrip.test.ts.
function docWith(text: DeltaSpan[]): DocDocument {
  const result = validateDocDocument({
    schemaVersion: 1,
    id: "doc-test",
    title: "Test",
    root: "root",
    blocks: {
      root: { id: "root", type: "page", props: {}, children: ["p1"] },
      p1: { id: "p1", type: "paragraph", props: {}, text, children: [] },
    },
  });
  if (!result.ok) throw new Error(JSON.stringify(result.issues));
  return result.document;
}

const ids = () => {
  let n = 0;
  return () => `fresh-${(n += 1)}`;
};

/** Deterministic id factory for tests — never collides within a single run. */
function makeIdFactory(prefix: string) {
  let n = 0;
  return () => `${prefix}-${(n += 1)}`;
}

describe("convert: docToPM / pmToDoc round-trip", () => {
  it("preserves stored visual metadata when editing markup and a video caption", () => {
    const html = { html: "<p>Before</p>", title: "Map", caption: "Legacy", height: 320, allowScripts: true };
    const video = { src: "./assets/videos/demo.mp4", title: "Demo", caption: "Before" };
    const doc: DocDocument = {
      schemaVersion: 1, id: "visuals", root: "root",
      blocks: {
        root: { id: "root", type: "paragraph", props: {}, children: ["h", "v"] },
        h: { id: "h", type: "html", props: html, children: [] },
        v: { id: "v", type: "video", props: video, children: [] },
      },
    };
    const pm = docToPM(doc);
    Object.assign(pm.content![0]!.attrs!.blockProps as typeof html, { html: "<p>After</p>" });
    Object.assign(pm.content![1]!.attrs!.blockProps as typeof video, { caption: "After" });
    const edited = pmToDoc(pm, doc, ids());
    const saved = applyOps(doc, diffToOps(doc, edited));
    if (!saved.ok) throw new Error(JSON.stringify(saved));
    expect(saved.doc.blocks.h!.props).toEqual({ ...html, html: "<p>After</p>" });
    expect(saved.doc.blocks.v!.props).toEqual({ ...video, caption: "After" });
  });

  it("round-trips the full 14-block-type fixture losslessly", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const back = pmToDoc(pm, doc, makeIdFactory("fresh"));

    // Same set of block ids, same tree shape, same content.
    expect(Object.keys(back.blocks).sort()).toEqual(Object.keys(doc.blocks).sort());
    for (const id of Object.keys(doc.blocks)) {
      expect(back.blocks[id]).toEqual(doc.blocks[id]);
    }
    expect(back.root).toBe(doc.root);
    expect(back.id).toBe(doc.id);
    expect(back.title).toBe(doc.title);
  });

  it("preserves every mark (bold/italic/strike/code/link) and the reference span exactly", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const back = pmToDoc(pm, doc, makeIdFactory("fresh"));
    expect(back.blocks["p-intro"]!.text).toEqual(doc.blocks["p-intro"]!.text);
  });

  it("preserves heading level, list-item nesting, and code language", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const back = pmToDoc(pm, doc, makeIdFactory("fresh"));
    expect(back.blocks.h1!.props).toEqual({ level: 1 });
    expect(back.blocks["h2-structure"]!.props).toEqual({ level: 2 });
    expect(back.blocks["li-a"]!.children).toEqual(["li-a-1"]);
    // code-1 also carries `annotations` in the fixture — promotion only pulls
    // `language` out; everything else must ride through blockProps verbatim.
    expect(back.blocks["code-1"]!.props).toEqual(doc.blocks["code-1"]!.props);
    expect(back.blocks["code-1"]!.props.language).toBe("typescript");
  });

  it("emits code blocks as flat text (their `text*` schema), not inside a docBlockText wrapper", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const code = (pm.content ?? []).find((node) => node.attrs?.blockId === "code-1");
    expect(code?.type).toBe("docCodeBlock");
    expect(code?.content?.every((child) => child.type === "text")).toBe(true);
  });

  it("reads code text back from flat content and from a legacy docBlockText wrapper", () => {
    const doc = loadFixture();
    const flat = docToPM(doc);
    const expected = doc.blocks["code-1"]!.text;
    expect(pmToDoc(flat, doc, makeIdFactory("fresh")).blocks["code-1"]!.text).toEqual(expected);

    const legacy: PMNode = {
      ...flat,
      content: (flat.content ?? []).map((node) =>
        node.attrs?.blockId === "code-1"
          ? { ...node, content: [{ type: "docBlockText", content: node.content ?? [] }] }
          : node,
      ),
    };
    expect(pmToDoc(legacy, doc, makeIdFactory("fresh")).blocks["code-1"]!.text).toEqual(expected);
  });

  it("preserves atom block type props verbatim (canvas/image/video/file-tree/structured-table/interaction-surface)", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const back = pmToDoc(pm, doc, makeIdFactory("fresh"));
    for (const id of [
      "canvas-1",
      "image-1",
      "video-1",
      "tree-1",
      "table-1",
      "interaction-surface-1",
    ]) {
      expect(back.blocks[id]).toEqual(doc.blocks[id]);
    }
  });

  it("preserves every block id through the round trip (§8.3)", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const back = pmToDoc(pm, doc, makeIdFactory("fresh"));
    for (const id of Object.keys(doc.blocks)) {
      expect(back.blocks[id]?.id).toBe(id);
    }
  });

  it("mints a fresh id for a PM node with no blockId attr (freshly inserted block)", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const freshNode: PMNode = {
      type: "docParagraph",
      content: [{ type: "docBlockText", content: [{ type: "text", text: "Brand new" }] }],
    };
    (pm.content as PMNode[]).push(freshNode);
    const back = pmToDoc(pm, doc, makeIdFactory("fresh"));
    const newIds = Object.keys(back.blocks).filter((id) => !(id in doc.blocks));
    expect(newIds).toHaveLength(1);
    expect(back.blocks[newIds[0]!]!.text).toEqual([{ insert: "Brand new" }]);
  });
});

describe("diffToOps", () => {
  it.each([
    ["editing one paragraph's text produces exactly one updateBlock for that block", () => {
      const doc = loadFixture();
      const pm = docToPM(doc);
      const h1 = (pm.content as PMNode[]).find((n) => n.attrs?.blockId === "h1")!;
      h1.content = [
        { type: "docBlockText", content: [{ type: "text", text: "Docs Model Sample (edited)" }] },
      ];
      const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));

      const ops = diffToOps(doc, edited);
      expect(ops).toEqual([
        { type: "updateBlock", blockId: "h1", text: [{ insert: "Docs Model Sample (edited)" }] },
      ]);
    }],
    ["a real edit to such a block still emits an updateBlock", () => {
      const doc = docWith([{ insert: "one." }, { insert: " two." }]);
      const back = pmToDoc(docToPM(doc), doc, ids());
      back.blocks.p1!.text = [{ insert: "one. two!" }];
      expect(diffToOps(doc, back)).toEqual([
        { type: "updateBlock", blockId: "p1", text: [{ insert: "one. two!" }] },
      ]);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("no-op edit (round trip with no changes) produces zero ops", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));
    expect(diffToOps(doc, edited)).toEqual([]);
  });

  it("adding a new block produces exactly one insertBlock with the right parent/index", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const rootContent = pm.content as PMNode[];
    const insertAt = rootContent.findIndex((n) => n.attrs?.blockId === "divider-1");
    const freshNode: PMNode = {
      type: "docParagraph",
      content: [{ type: "docBlockText", content: [{ type: "text", text: "Inserted paragraph" }] }],
    };
    rootContent.splice(insertAt, 0, freshNode);
    const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));

    const ops = diffToOps(doc, edited);
    expect(ops).toHaveLength(1);
    expect(ops[0]!.type).toBe("insertBlock");
    if (ops[0]!.type === "insertBlock") {
      expect(ops[0]!.parentId).toBe(doc.root);
      expect(ops[0]!.index).toBe(insertAt);
      expect(ops[0]!.blockType).toBe("paragraph");
      expect(ops[0]!.text).toEqual([{ insert: "Inserted paragraph" }]);
    }
  });

  it("mixed batch: one edit, one insert, one delete in a single diff", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const rootContent = pm.content as PMNode[];

    // Edit h1's text.
    const h1 = rootContent.find((n) => n.attrs?.blockId === "h1")!;
    h1.content = [{ type: "docBlockText", content: [{ type: "text", text: "Edited heading" }] }];

    // Delete p-invariant.
    const invariantIdx = rootContent.findIndex((n) => n.attrs?.blockId === "p-invariant");
    rootContent.splice(invariantIdx, 1);

    // Insert a new paragraph at the end.
    rootContent.push({
      type: "docParagraph",
      content: [{ type: "docBlockText", content: [{ type: "text", text: "New tail" }] }],
    });

    const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));
    const ops = diffToOps(doc, edited);

    expect(ops.some((op) => op.type === "deleteBlock" && op.blockId === "p-invariant")).toBe(true);
    expect(
      ops.some(
        (op) =>
          op.type === "updateBlock" &&
          op.blockId === "h1" &&
          JSON.stringify(op.text) === JSON.stringify([{ insert: "Edited heading" }]),
      ),
    ).toBe(true);
    expect(
      ops.some(
        (op) => op.type === "insertBlock" && op.blockType === "paragraph" && op.blockId.startsWith("fresh-"),
      ),
    ).toBe(true);
  });

  it("changing a prop (e.g. callout tone) produces exactly one updateBlock with a minimal patch", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const rootContent = pm.content as PMNode[];
    const callout = rootContent.find((n) => n.attrs?.blockId === "callout-1")!;
    (callout.attrs!.blockProps as Record<string, unknown>).tone = "warning";
    const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));

    const ops = diffToOps(doc, edited);
    expect(ops).toEqual([
      { type: "updateBlock", blockId: "callout-1", props: { tone: "warning" } },
    ]);
  });

  it("toggling a task item's checkbox is one props-only updateBlock that keeps the block id", () => {
    const doc = loadFixture();
    doc.blocks["li-b"] = { ...doc.blocks["li-b"]!, props: { checked: false } };
    const pm = docToPM(doc);
    const findItem = (nodes: PMNode[]): PMNode | undefined => {
      for (const node of nodes) {
        if (node.attrs?.blockId === "li-b") return node;
        const nested = findItem((node.content as PMNode[] | undefined) ?? []);
        if (nested) return nested;
      }
      return undefined;
    };
    const item = findItem(pm.content as PMNode[])!;
    // `checked` is promoted to its own PM attr (like `ordered`), never left in blockProps.
    expect(item.attrs?.checked).toBe(false);
    expect(item.attrs?.blockProps).toEqual({});

    // Unchanged round trip: lossless, zero ops.
    expect(pmToDoc(pm, doc, makeIdFactory("fresh")).blocks["li-b"]?.props).toEqual({ checked: false });
    expect(diffToOps(doc, pmToDoc(pm, doc, makeIdFactory("fresh")))).toEqual([]);

    item.attrs = { ...item.attrs, checked: true };
    const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));
    expect(edited.blocks["li-b"]?.props).toEqual({ checked: true });
    expect(diffToOps(doc, edited)).toEqual([
      { type: "updateBlock", blockId: "li-b", props: { checked: true } },
    ]);
  });

  it("a plain list item round-trips without growing a checked prop", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const back = pmToDoc(pm, doc, makeIdFactory("fresh"));
    for (const id of ["li-a", "li-a-1", "li-b"]) {
      expect(Object.hasOwn(back.blocks[id]!.props, "checked")).toBe(false);
    }
  });

  it.each([
    ["Enter-split duplicating a blockId attr: head keeps the id, tail mints fresh, exactly one insertBlock", () => {
      const doc = loadFixture();
      const pm = docToPM(doc);
      const rootContent = pm.content as PMNode[];
      const idx = rootContent.findIndex((n) => n.attrs?.blockId === "p-invariant");
      const original = rootContent[idx];
      // PM's Enter-split copies the node's attrs onto the new node, so BOTH
      // halves briefly carry the same blockId attr — pmToDoc must keep the id
      // on the FIRST (head) occurrence and mint fresh for the tail.
      const head: PMNode = {
        type: "docParagraph",
        attrs: { ...original!.attrs },
        content: [{ type: "docBlockText", content: [{ type: "text", text: "Stable ids are" }] }],
      };
      const tail: PMNode = {
        type: "docParagraph",
        attrs: { ...original!.attrs },
        content: [
          { type: "docBlockText", content: [{ type: "text", text: " a system invariant." }] },
        ],
      };
      rootContent.splice(idx, 1, head, tail);
      const edited = pmToDoc(pm, doc, makeIdFactory("split"));

      expect(edited.blocks["p-invariant"]!.text).toEqual([{ insert: "Stable ids are" }]);
      const freshIds = Object.keys(edited.blocks).filter((id) => !(id in doc.blocks));
      expect(freshIds).toEqual(["split-1"]);
      expect(edited.blocks["split-1"]!.text).toEqual([{ insert: " a system invariant." }]);

      const ops = diffToOps(doc, edited);
      const inserts = ops.filter((op) => op.type === "insertBlock");
      expect(inserts).toHaveLength(1);
      expect(inserts[0]!.type === "insertBlock" && inserts[0]!.blockId).toBe("split-1");
      expect(ops.filter((op) => op.type === "deleteBlock")).toHaveLength(0);

      const applied = applyOps(doc, ops);
      expect(applied.ok).toBe(true);
      if (applied.ok) expect(applied.doc.blocks).toEqual(edited.blocks);
    }],
    ["paste-duplicating an existing block: original keeps its id, the copy mints fresh", () => {
      const doc = loadFixture();
      const pm = docToPM(doc);
      const rootContent = pm.content as PMNode[];
      const original = rootContent.find((n) => n.attrs?.blockId === "p-invariant")!;
      // Paste inserts an exact structural copy INCLUDING the blockId attr.
      rootContent.push(JSON.parse(JSON.stringify(original)) as PMNode);
      const edited = pmToDoc(pm, doc, makeIdFactory("paste"));

      // The original (first in document order) is untouched; the copy is fresh.
      expect(edited.blocks["p-invariant"]).toEqual(doc.blocks["p-invariant"]);
      const ops = diffToOps(doc, edited);
      expect(ops).toHaveLength(1);
      expect(ops[0]!.type).toBe("insertBlock");
      if (ops[0]!.type === "insertBlock") {
        expect(ops[0]!.blockId).toBe("paste-1");
        expect(ops[0]!.parentId).toBe(doc.root);
        expect(ops[0]!.text).toEqual(doc.blocks["p-invariant"]!.text);
      }

      const applied = applyOps(doc, ops);
      expect(applied.ok).toBe(true);
      if (applied.ok) expect(applied.doc.blocks).toEqual(edited.blocks);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("block type change on a surviving id emits deleteBlock + fresh-id insertBlock, never a silent props-only update (§8.3)", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));
    // Simulate a (hypothetical) block type-preserving "turn into": same id,
    // different block type. updateBlock has no block type field, so a props-only
    // update would silently drop this.
    edited.blocks["p-invariant"] = { ...edited.blocks["p-invariant"]!, type: "callout" };

    const invariantIndex = doc.blocks[doc.root]!.children.indexOf("p-invariant");
    const ops = diffToOps(doc, edited, makeIdFactory("fl"));
    expect(ops).toEqual([
      { type: "deleteBlock", blockId: "p-invariant", mode: "subtree" },
      {
        type: "insertBlock",
        blockId: "fl-1",
        parentId: doc.root,
        index: invariantIndex,
        blockType: "callout",
        props: {},
        text: [{ insert: "Stable ids are a system invariant." }],
      },
    ]);

    const applied = applyOps(doc, ops);
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(applied.doc.blocks["p-invariant"]).toBeUndefined();
      expect(applied.doc.blocks["fl-1"]!.type).toBe("callout");
      expect(applied.doc.blocks[applied.doc.root]!.children[invariantIndex]).toBe("fl-1");
    }
  });

  it("block type change on a block WITH children re-inserts the whole surviving subtree fresh", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));
    edited.blocks["li-a"] = { ...edited.blocks["li-a"]!, type: "paragraph" };

    const liAIndex = doc.blocks[doc.root]!.children.indexOf("li-a");
    const ops = diffToOps(doc, edited, makeIdFactory("fl"));
    // One subtree delete covers li-a-1 too; both replacement blocks are
    // inserted fresh, parent before child.
    expect(ops).toEqual([
      { type: "deleteBlock", blockId: "li-a", mode: "subtree" },
      {
        type: "insertBlock",
        blockId: "fl-1",
        parentId: doc.root,
        index: liAIndex,
        blockType: "paragraph",
        props: {},
        text: [{ insert: "First item" }],
      },
      {
        type: "insertBlock",
        blockId: "fl-2",
        parentId: "fl-1",
        index: 0,
        blockType: "list-item",
        props: {},
        text: [{ insert: "Nested item under the first" }],
      },
    ]);

    const applied = applyOps(doc, ops);
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(applied.doc.blocks["li-a"]).toBeUndefined();
      expect(applied.doc.blocks["li-a-1"]).toBeUndefined();
      expect(applied.doc.blocks["fl-1"]!.children).toEqual(["fl-2"]);
    }
  });

  it.each([
    ["deleting a parent with a nested child emits ONE deleteBlock and reconciles via applyOps", () => {
      const doc = loadFixture();
      const pm = docToPM(doc);
      const rootContent = pm.content as PMNode[];
      const idx = rootContent.findIndex((n) => n.attrs?.blockId === "li-a");
      rootContent.splice(idx, 1); // removes li-a AND its nested li-a-1
      const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));

      const ops = diffToOps(doc, edited);
      // li-a-1 must NOT get its own deleteBlock — it would run after li-a's
      // subtree delete already removed it and fail the whole batch.
      expect(ops).toEqual([{ type: "deleteBlock", blockId: "li-a", mode: "subtree" }]);

      const applied = applyOps(doc, ops);
      expect(applied.ok).toBe(true);
      if (applied.ok) expect(applied.doc.blocks).toEqual(edited.blocks);
    }],
    ["deleting a block produces exactly one deleteBlock", () => {
      const doc = loadFixture();
      const pm = docToPM(doc);
      const rootContent = pm.content as PMNode[];
      const idx = rootContent.findIndex((n) => n.attrs?.blockId === "p-invariant");
      rootContent.splice(idx, 1);
      const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));

      const ops = diffToOps(doc, edited);
      expect(ops).toEqual([{ type: "deleteBlock", blockId: "p-invariant", mode: "subtree" }]);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("a block that escaped a deleted subtree is re-inserted fresh, and the batch applies cleanly", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    const rootContent = pm.content as PMNode[];
    // Cut li-a-1 out of li-a, paste it at top level (blockId attr rides
    // along), then delete li-a — li-a-1's backend copy dies with li-a's
    // subtree delete, so a moveBlock for it would fail mid-batch.
    const liA = rootContent.find((n) => n.attrs?.blockId === "li-a")!;
    const escaped = (liA.content as PMNode[]).splice(1, 1)[0];
    const idx = rootContent.findIndex((n) => n.attrs?.blockId === "li-a");
    rootContent.splice(idx, 1, escaped!);
    const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));
    expect(edited.blocks["li-a-1"]).toBeDefined(); // id survived the PM edit

    const ops = diffToOps(doc, edited, makeIdFactory("esc"));
    expect(ops).toEqual([
      { type: "deleteBlock", blockId: "li-a", mode: "subtree" },
      {
        type: "insertBlock",
        blockId: "esc-1",
        parentId: doc.root,
        index: doc.blocks[doc.root]!.children.indexOf("li-a"),
        blockType: "list-item",
        props: {},
        text: [{ insert: "Nested item under the first" }],
      },
    ]);
    expect(ops.filter((op) => op.type === "moveBlock")).toHaveLength(0);

    const applied = applyOps(doc, ops);
    expect(applied.ok).toBe(true);
    if (applied.ok) {
      expect(applied.doc.blocks["li-a"]).toBeUndefined();
      expect(applied.doc.blocks["esc-1"]!.text).toEqual([{ insert: "Nested item under the first" }]);
    }
  });

  it.each([
    ["reorder reconciliation: applying diffToOps output via applyOps reproduces the edited doc exactly", () => {
      const doc = loadFixture();
      const pm = docToPM(doc);
      const rootContent = pm.content as PMNode[];
      const liAIdx = rootContent.findIndex((n) => n.attrs?.blockId === "li-a");
      const [liA] = rootContent.splice(liAIdx, 1);
      const liBIdx = rootContent.findIndex((n) => n.attrs?.blockId === "li-b");
      rootContent.splice(liBIdx + 1, 0, liA!);
      const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));

      const ops = diffToOps(doc, edited);
      const applied = applyOps(doc, ops);
      expect(applied.ok).toBe(true);
      if (applied.ok) {
        expect(applied.doc.blocks[applied.doc.root]!.children).toEqual(
          edited.blocks[edited.root]!.children,
        );
        expect(applied.doc.blocks).toEqual(edited.blocks);
      }
    }],
    ["reordering siblings produces moveBlock ops for the displaced blocks", () => {
      const doc = loadFixture();
      const pm = docToPM(doc);
      const rootContent = pm.content as PMNode[];
      const liAIdx = rootContent.findIndex((n) => n.attrs?.blockId === "li-a");
      const [liA] = rootContent.splice(liAIdx, 1);
      const liBIdx = rootContent.findIndex((n) => n.attrs?.blockId === "li-b");
      rootContent.splice(liBIdx + 1, 0, liA!);
      const edited = pmToDoc(pm, doc, makeIdFactory("fresh"));

      const ops = diffToOps(doc, edited);
      const moveOps = ops.filter((op) => op.type === "moveBlock");
      expect(moveOps.length).toBeGreaterThan(0);
      expect(moveOps.some((op) => op.type === "moveBlock" && op.blockId === "li-a")).toBe(true);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

describe("convert: corrupted clipboard payloads never reach the doc", () => {
  it.each([
    ['converts a docReference whose ref is the literal string "[object Object]" to plain text with no reference attribute', () => {
      const doc = loadFixture();
      const pm = docToPM(doc);
      pm.content = [
        {
          type: "docParagraph",
          attrs: { blockId: "p-corrupt", blockProps: {} },
          content: [
            {
              type: "docBlockText",
              content: [
                { type: "text", text: "See " },
                { type: "docReference", attrs: { ref: "[object Object]", label: "Manifesto" } },
              ],
            },
          ],
        },
      ];

      const back = pmToDoc(pm, doc, makeIdFactory("fresh"));
      expect(back.blocks["p-corrupt"]!.text).toEqual([{ insert: "See " }, { insert: "Manifesto" }]);
      expect(validateDocDocument(back).ok).toBe(true);
    }],
    ["drops a structurally invalid reference object (bad kind / empty path) the same way", () => {
      const doc = loadFixture();
      const pm = docToPM(doc);
      pm.content = [
        {
          type: "docParagraph",
          attrs: { blockId: "p-corrupt", blockProps: {} },
          content: [
            {
              type: "docBlockText",
              content: [
                { type: "docReference", attrs: { ref: { kind: "nope", path: "" }, label: "Chip" } },
              ],
            },
          ],
        },
      ];

      const back = pmToDoc(pm, doc, makeIdFactory("fresh"));
      expect(back.blocks["p-corrupt"]!.text).toEqual([{ insert: "Chip" }]);
      expect(validateDocDocument(back).ok).toBe(true);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("drops corrupted blockProps/blockText (non-object/non-span-array) instead of emitting junk", () => {
    const doc = loadFixture();
    const pm = docToPM(doc);
    pm.content = [
      {
        type: "docFileTree",
        attrs: { blockId: "m-corrupt", blockProps: "[object Object]", blockText: "[object Object]" },
      },
    ];

    const back = pmToDoc(pm, doc, makeIdFactory("fresh"));
    expect(back.blocks["m-corrupt"]!.props).toEqual({});
    expect(back.blocks["m-corrupt"]!.text).toBeUndefined();
    expect(validateDocDocument(back).ok).toBe(true);
  });
});

it("a removed prop stays removed after the batch crosses the JSON wire", () => {
  const doc = loadFixture();
  doc.blocks["li-b"] = { ...doc.blocks["li-b"]!, props: { checked: true } };
  const edited = structuredClone(doc);
  edited.blocks["li-b"]!.props = { ordered: false };
  delete edited.blocks["code-1"]!.props.language;

  const applied = applyOps(doc, JSON.parse(JSON.stringify(diffToOps(doc, edited))));
  expect(applied.ok && applied.doc.blocks).toEqual(edited.blocks);
  const undone = applied.ok && applyOps(applied.doc, applied.inverse, undefined, { validateProps: false });
  expect(undone && undone.ok && undone.doc.blocks).toEqual(doc.blocks);
});

describe("diffToOps batches apply in order", () => {
  type Tree = { [id: string]: Tree };

  function treeDoc(tree: Tree): DocDocument {
    const doc: DocDocument = {
      schemaVersion: 1,
      id: "tree",
      root: "root",
      blocks: { root: { id: "root", type: "paragraph", props: {}, children: Object.keys(tree) } },
    };
    const add = (nodes: Tree) => {
      for (const [id, kids] of Object.entries(nodes)) {
        doc.blocks[id] = { id, type: "list-item", props: {}, text: [{ insert: id }], children: Object.keys(kids) };
        add(kids);
      }
    };
    add(tree);
    return doc;
  }

  /** The tree by block text: a block that left a deleted parent keeps its text and gets a new id. */
  function outline(doc: DocDocument, id = doc.root): unknown[] {
    return doc.blocks[id]!.children.map((child) => [doc.blocks[child]!.text?.[0]?.insert, outline(doc, child)]);
  }

  function expectReaches(base: DocDocument, edited: DocDocument) {
    const applied = applyOps(base, diffToOps(base, edited, makeIdFactory("new")));
    expect(applied.ok ? outline(applied.doc) : applied.issues).toEqual(outline(edited));
  }

  it.each<[string, Tree, Tree]>([
    ["Tab, then Enter: a new item follows a block that moves", { A: {}, B: {} }, { A: { B: {}, Y: {} } }],
    ["a nested item dragged above its parent", { A: { B: {} } }, { B: {}, A: {} }],
    ["a parent moved into its own child", { A: { B: {} } }, { B: { A: {} } }],
  ])("%s", (_title, base, edited) => expectReaches(treeDoc(base), treeDoc(edited)));

  it("reaches the edited tree from any base tree (seeded)", () => {
    let seed = 7;
    const below = (n: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      return (seed >>> 8) % n;
    };
    /** A tree over a random pick of `ids`, each block at a random place. */
    const randomDoc = (ids: string[], keep: number): DocDocument => {
      const doc = treeDoc({});
      const left = ids.filter(() => below(100) < keep);
      while (left.length > 0) {
        const [id] = left.splice(below(left.length), 1) as [string];
        const parents = Object.values(doc.blocks);
        const { children } = parents[below(parents.length)]!;
        children.splice(below(children.length + 1), 0, id);
        doc.blocks[id] = { id, type: "list-item", props: {}, text: [{ insert: id }], children: [] };
      }
      return doc;
    };
    for (let run = 0; run < 300; run += 1) {
      // Even runs delete nothing, so every shared block must move.
      expectReaches(randomDoc(["a", "b", "c", "d", "e", "f"], 100), randomDoc(["a", "b", "c", "d", "e", "f", "x", "y"], run % 2 ? 75 : 100));
    }
  });
});

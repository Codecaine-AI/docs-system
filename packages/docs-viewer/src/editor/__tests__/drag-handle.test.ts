import { afterEach, describe, expect, it } from "bun:test";
import { Editor, type JSONContent } from "@tiptap/core";
import { NodeSelection, TextSelection } from "@tiptap/pm/state";
import StarterKit from "@tiptap/starter-kit";
import { ATOM_BLOCK_NODES, TEXT_BLOCK_NODES } from "../core/schema";
import {
  DocDragHandle,
  buildDragGhost,
  gripCenterY,
  gripTarget,
  topLevelBlockPos,
} from "../views/drag-handle";

/**
 * Drag-grip position resolution (drag-handle.ts topLevelBlockPos) over the
 * REAL schema, text blocks and atom leaves alike. The bug under test: the
 * previous `posAtDOM(block, 0) - 1` arithmetic assumed border-1 nodes, so
 * every atom block (image, video, canvas, divider, …; border 0) resolved
 * one position early, nodeAt() missed, and the grip never appeared for
 * them — atoms couldn't be grip-selected or dragged at all (Ford, dogfood
 * round 2). The helper must return the block's own position for EVERY
 * top-level child of view.dom.
 */

let editors: Editor[] = [];

afterEach(() => {
  for (const editor of editors) editor.destroy();
  editors = [];
});

function createEditor(content: JSONContent[]): Editor {
  const editor = new Editor({
    extensions: [
      StarterKit.configure({
        blockquote: false,
        bulletList: false,
        codeBlock: false,
        dropcursor: false,
        gapcursor: false,
        heading: false,
        horizontalRule: false,
        listItem: false,
        listKeymap: false,
        orderedList: false,
        paragraph: false,
        trailingNode: false,
        undoRedo: false,
      }),
      ...TEXT_BLOCK_NODES,
      ...ATOM_BLOCK_NODES,
      DocDragHandle,
    ],
    content: { type: "doc", content },
    injectCSS: false,
  });
  editors.push(editor);
  return editor;
}

function wrapper(text?: string): JSONContent {
  return { type: "docBlockText", content: text ? [{ type: "text", text }] : [] };
}

function paragraph(text: string, blockId: string): JSONContent {
  return { type: "docParagraph", attrs: { blockId }, content: [wrapper(text)] };
}

/** Every top-level node's (pos, type name), in document order. */
function topLevelNodes(editor: Editor): Array<{ pos: number; name: string }> {
  const nodes: Array<{ pos: number; name: string }> = [];
  editor.state.doc.forEach((node, offset) => nodes.push({ pos: offset, name: node.type.name }));
  return nodes;
}

describe("topLevelBlockPos", () => {
  it.each([
    ["resolves every top-level block — text and atom alike — to its own position", () => {
      const editor = createEditor([
        paragraph("before", "b1"),
        { type: "docCanvas", attrs: { blockId: "b2", blockProps: { canvasId: "board" } } },
        { type: "docImage", attrs: { blockId: "b3", blockProps: { src: "a.png" } } },
        { type: "docDivider", attrs: { blockId: "b4" } },
        paragraph("after", "b5"),
      ]);

      const expected = topLevelNodes(editor);
      const children = Array.from(editor.view.dom.children) as HTMLElement[];
      expect(children.length).toBe(expected.length);

      for (const [index, child] of children.entries()) {
        const pos = topLevelBlockPos(editor.view, child);
        expect(pos, `child ${index} (${expected[index]!.name})`).toBe(expected[index]!.pos);
        expect(editor.state.doc.nodeAt(pos!)?.type.name).toBe(expected[index]!.name);
      }
    }],
    ["returns a position that supports NodeSelection on an atom block", () => {
      const editor = createEditor([
        paragraph("intro", "b1"),
        { type: "docVideo", attrs: { blockId: "b2", blockProps: { src: "clip.mp4" } } },
      ]);

      const videoElement = Array.from(editor.view.dom.children)[1] as HTMLElement;
      const pos = topLevelBlockPos(editor.view, videoElement);
      expect(pos).not.toBeNull();
      const selection = NodeSelection.create(editor.state.doc, pos!);
      expect(selection.node.type.name).toBe("docVideo");
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it.each([
    ["builds a body-level full-block drag ghost without the selection class", () => {
      const editor = createEditor([paragraph("hold my beer", "b1")]);
      const block = editor.view.dom.children[0] as HTMLElement;
      block.classList.add("ProseMirror-selectednode");

      const ghost = buildDragGhost([block]);
      try {
        expect(ghost.parentElement).toBe(document.body);
        expect(ghost.className).toBe("docs-drag-image");
        // The ENTIRE block rides along (text included), minus the selection
        // class — the floating copy must not inherit the highlight/dim state.
        const clone = ghost.firstElementChild as HTMLElement;
        expect(clone.textContent).toBe("hold my beer");
        expect(clone.classList.contains("ProseMirror-selectednode")).toBe(false);
        // Parked offscreen, not interactive.
        expect(ghost.style.top).toBe("-10000px");
        expect(ghost.style.pointerEvents).toBe("none");
      } finally {
        ghost.remove();
      }
    }],
    ["carries the typography context's classes onto the ghost so text sizing matches", () => {
      const context = document.createElement("div");
      context.className = "docs-markdown prose prose-sm text-sm leading-[1.7]";
      const block = document.createElement("div");
      block.textContent = "styled";
      context.appendChild(block);
      document.body.appendChild(context);

      const ghost = buildDragGhost([block]);
      try {
        expect(ghost.classList.contains("docs-drag-image")).toBe(true);
        // The wrapper's cascade re-applies inside the ghost — without these
        // classes the floating clone rendered at body-default text size.
        expect(ghost.classList.contains("docs-markdown")).toBe(true);
        expect(ghost.classList.contains("prose-sm")).toBe(true);
      } finally {
        ghost.remove();
        context.remove();
      }
    }],
    ["stacks one clone per block for a multi-block ghost", () => {
      const editor = createEditor([paragraph("first", "b1"), paragraph("second", "b2")]);
      const blocks = Array.from(editor.view.dom.children) as HTMLElement[];
      blocks[1]!.classList.add("docs-block-multi-selected");

      const ghost = buildDragGhost(blocks);
      try {
        expect(ghost.children.length).toBe(2);
        expect(ghost.children[0]!.textContent).toBe("first");
        expect(ghost.children[1]!.textContent).toBe("second");
        expect((ghost.children[1] as HTMLElement).classList.contains("docs-block-multi-selected")).toBe(
          false,
        );
      } finally {
        ghost.remove();
      }
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

/**
 * A block goes blue only from its grip or a drag-select band (Ford,
 * 2026-10-01). ProseMirror's default turned a click inside any atom — opening
 * a state shape or interaction surface — into a NodeSelection over the whole
 * block. The plugin's click props are the entry points PM's own mouse
 * handling calls (happy-dom has no layout for posAtCoords), so the tests
 * drive them directly.
 */
describe("clicks inside an atom block", () => {
  function atomEditor(): { editor: Editor; atomPos: number } {
    const editor = createEditor([
      paragraph("intro", "b1"),
      { type: "docStateShape", attrs: { blockId: "b2", blockProps: { fields: [] } } },
    ]);
    const atomPos = topLevelNodes(editor).find((n) => n.name === "docStateShape")!.pos;
    return { editor, atomPos };
  }

  function click(editor: Editor, pos: number, name: "handleClickOn" | "handleTripleClickOn" = "handleClickOn") {
    const { view } = editor;
    const node = view.state.doc.nodeAt(pos)!;
    return view.someProp(name, (f) => f(view, pos, node, pos, new MouseEvent("mousedown"), true));
  }

  it("claims single and triple clicks so the block is not selected", () => {
    const { editor, atomPos } = atomEditor();
    const before = editor.state.selection;

    expect(click(editor, atomPos)).toBe(true);
    expect(click(editor, atomPos, "handleTripleClickOn")).toBe(true);
    expect(editor.state.selection.eq(before)).toBe(true);
  });

  it("drops a grip-made block selection to a caret instead of keeping it blue", () => {
    const { editor, atomPos } = atomEditor();
    editor.view.dispatch(
      editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, atomPos)),
    );

    click(editor, atomPos);

    expect(editor.state.selection).toBeInstanceOf(TextSelection);
    expect(editor.state.selection.empty).toBe(true);
  });

  it("leaves clicks in text blocks to ProseMirror", () => {
    const { editor } = atomEditor();
    expect(click(editor, 0)).toBeFalsy();
  });
});

function listItem(text: string, blockId: string, children: JSONContent[] = []): JSONContent {
  return { type: "docListItem", attrs: { blockId }, content: [wrapper(text), ...children] };
}

/** Pins an element's viewport rect (happy-dom has no layout). */
function pinRect(element: Element, top: number, height: number) {
  element.getBoundingClientRect = () =>
    ({ top, height, bottom: top + height, left: 0, right: 100, width: 100, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;
}

describe("gripTarget", () => {
  it("gives a nested list item its own grip, and everything else its top-level block", () => {
    const editor = createEditor([
      paragraph("intro", "p1"),
      listItem("parent", "li1", [listItem("child", "li2", [listItem("grandchild", "li3")])]),
    ]);
    const { view } = editor;
    const items = Array.from(view.dom.querySelectorAll("li")) as HTMLElement[];
    expect(items).toHaveLength(3);
    const posOf = (blockId: string) => {
      let found = -1;
      editor.state.doc.descendants((node, pos) => {
        if (node.attrs.blockId === blockId) found = pos;
      });
      return found;
    };

    const textOf = (item: HTMLElement): HTMLElement =>
      (item.querySelector("[data-doc-list-content], p, div") ?? item) as HTMLElement;
    expect(gripTarget(view, textOf(items[2]!))).toEqual({ element: items[2]!, pos: posOf("li3") });
    expect(gripTarget(view, textOf(items[1]!))).toEqual({ element: items[1]!, pos: posOf("li2") });
    expect(gripTarget(view, items[0]!)).toEqual({ element: items[0]!, pos: posOf("li1") });
    const intro = view.dom.children[0] as HTMLElement;
    expect(gripTarget(view, intro)).toEqual({ element: intro, pos: 0 });
  });
});

describe("gripCenterY", () => {
  it.each([
    ["centers on the first line box of a text block", () => {
      const editor = createEditor([paragraph("first line", "p1")]);
      // Computed styles need a connected element.
      document.body.appendChild(editor.view.dom);
      const block = editor.view.dom.children[0] as HTMLElement;
      const line = editor.view.nodeDOM(1) as HTMLElement;
      for (const element of [block, line]) {
        element.style.display = "block";
        element.style.lineHeight = "24px";
        element.style.paddingTop = "0px";
      }
      pinRect(block, 100, 60);
      pinRect(line, 104, 24);
      try {
        expect(gripCenterY(editor.view, 0, block)).toBe(116);
      } finally {
        editor.view.dom.remove();
      }
    }],
    ["centers on an atom's furniture anchor, but never on one inside a text block's children", () => {
      const editor = createEditor([
        { type: "docImage", attrs: { blockId: "img", blockProps: { src: "a.png" } } },
        listItem("item", "li1", [paragraph("nested", "p2")]),
      ]);
      const [image, item] = Array.from(editor.view.dom.children) as HTMLElement[];
      const head = document.createElement("div");
      head.setAttribute("data-docs-grip-anchor", "");
      image!.appendChild(head);
      pinRect(head, 10, 36);
      expect(gripCenterY(editor.view, 0, image!)).toBe(28);

      // An anchor in the list item's content (a nested block's header) is not
      // the item's first line: the item centers on its own text instead.
      const nested = item!.querySelector("p") ?? item!.lastElementChild!;
      const nestedHead = document.createElement("div");
      nestedHead.setAttribute("data-code-header", "");
      nested.appendChild(nestedHead);
      pinRect(nestedHead, 500, 32);
      const itemPos = editor.state.doc.child(0).nodeSize;
      document.body.appendChild(editor.view.dom);
      try {
        const line = editor.view.nodeDOM(itemPos + 1) as HTMLElement;
        line.style.display = "block";
        line.style.lineHeight = "24px";
        pinRect(line, 200, 24);
        expect(gripCenterY(editor.view, itemPos, item!)).toBe(212);
      } finally {
        editor.view.dom.remove();
      }
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
});

import { afterEach, describe, expect, it } from "bun:test";
import { fireEvent, waitFor } from "@testing-library/dom";
import { Editor, getSchema, Node } from "@tiptap/core";
import { EditorState } from "@tiptap/pm/state";
import { Layer } from "effect";
import {
  annotationLineRuns,
  parseCodeAnnotations,
} from "../components/code/annotations";
import {
  CODE_ANNOTATION_ROW_LIT_CLASSES,
  CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES,
  CODE_NOTE_LIT_CLASSES,
} from "../components/code/classes";
import { buildDecorations } from "../components/code/editor-highlight";
import { DocCodeBlock } from "../components/code/editor-nodes";
import { CodeBlockNodeView } from "../components/code/editor-node-view";
import { HIGHLIGHT_LANGUAGES } from "../components/code/highlight";
import { RANGE_CHIP_LIT_CLASSES } from "../components/linked-panels";
import { DocCodeBlockAttrs } from "../editor/views/atom-node-view";
import { EditorBridge, EffectUiRuntime, make as makeNodeView } from "../editor/views/effect-ui-node-view";
import { mountComponent } from "../effect-ui/testing/mount";

let mounted: Awaited<ReturnType<typeof mountComponent>> | undefined;
afterEach(async () => {
  await mounted?.unmount();
  mounted = undefined;
});

/** True when the element carries EVERY utility of a state class constant. */
function hasClasses(element: Element, classes: string): boolean {
  return classes.split(" ").every((token) => element.classList.contains(token));
}

/** The resting gutter mark: the annotation accent at 65%, drawn as an ::after bar. */
const RESTING_MARK = "after:border-[color:var(--docs-code-annotation-accent,#0b6e99)]/65";

describe("parseCodeAnnotations", () => {
  it.each([
    ["accepts well-formed entries and preserves optional labels", () => {
      expect(
        parseCodeAnnotations([
          { lines: "1-2", label: "Setup", note: "Declares the inputs." },
          { lines: "4", note: "Prints the result." },
        ]),
      ).toEqual([
        { lines: "1-2", note: "Declares the inputs.", label: "Setup" },
        { lines: "4", note: "Prints the result." },
      ]);
    }],
    ["keeps valid entries when mixed with junk", () => {
      expect(
        parseCodeAnnotations([{ lines: "2", note: "kept" }, { lines: 9, note: "dropped" }]),
      ).toEqual([{ lines: "2", note: "kept" }]);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("drops malformed entries and returns null when nothing survives", () => {
    expect(
      parseCodeAnnotations([
        "not-an-object",
        { lines: "", note: "empty lines" },
        { lines: "3", note: "   " },
        { lines: 4, note: "numeric lines" },
        { note: "missing lines" },
      ]),
    ).toBeNull();
    expect(parseCodeAnnotations([])).toBeNull();
    expect(parseCodeAnnotations(undefined)).toBeNull();
    expect(parseCodeAnnotations("junk")).toBeNull();
  });
});

describe("annotationLineRuns", () => {
  it.each([
    ["merges contiguous covered lines into one run per owning note", () => {
      expect(annotationLineRuns(6, [{ lines: "2-4", note: "n" }])).toEqual([
        { start: 2, length: 3, annotationIndex: 0 },
      ]);
      expect(annotationLineRuns(6, [{ lines: "1,3,4", note: "n" }])).toEqual([
        { start: 1, length: 1, annotationIndex: 0 },
        { start: 3, length: 2, annotationIndex: 0 },
      ]);
    }],
    ["breaks runs where ownership changes, resolving overlaps to the earliest note", () => {
      expect(
        annotationLineRuns(6, [
          { lines: "1-2", note: "first" },
          { lines: "2-4", note: "second" },
        ]),
      ).toEqual([
        { start: 1, length: 2, annotationIndex: 0 },
        { start: 3, length: 2, annotationIndex: 1 },
      ]);
      // Adjacent-but-distinct notes stay separate runs even with no gap.
      expect(
        annotationLineRuns(6, [
          { lines: "1", note: "a" },
          { lines: "2", note: "b" },
        ]),
      ).toEqual([
        { start: 1, length: 1, annotationIndex: 0 },
        { start: 2, length: 1, annotationIndex: 1 },
      ]);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("clamps out-of-range parts and ignores unparseable ranges", () => {
    expect(annotationLineRuns(3, [{ lines: "2-99", note: "n" }])).toEqual([
      { start: 2, length: 2, annotationIndex: 0 },
    ]);
    expect(annotationLineRuns(3, [{ lines: "50-60", note: "n" }])).toEqual([]);
    expect(annotationLineRuns(3, [{ lines: "junk", note: "n" }])).toEqual([]);
    expect(annotationLineRuns(0, [{ lines: "1", note: "n" }])).toEqual([]);
  });
});

/**
 * Mounts the node view on its own: the node's attrs as props, and an editor
 * bridge whose node has `text`. Its events are the attrs writes the editor
 * would run.
 */
async function renderNodeView(
  blockProps: Record<string, unknown>,
  options?: { text?: string; language?: string | null },
) {
  const text = options?.text ?? "const a = 1;\nconst b = 2;\nconst c = a + b;";
  const node = { textContent: text };
  const bridge = Layer.succeed(EditorBridge, {
    editor: { state: { doc: { nodeAt: () => node } }, on: () => undefined, off: () => undefined } as unknown as Editor,
    views: new Map([[1, { getPos: () => 0, contentDOM: undefined, ownUndoStep: false, refresh: () => undefined }]]),
  });
  const view = await mountComponent(
    CodeBlockNodeView,
    {
      attrs: { blockId: "code-1", blockProps, language: options?.language ?? null },
      node: "docCodeBlock",
      view: 1,
      editable: true,
      context: {},
    },
    { layer: bridge },
  );
  mounted = view as typeof mounted;
  const container = view.container;
  const fire = async (run: () => void) => {
    run();
    await view.settle();
  };
  /** The language each attrs write asked for. */
  const updates = () =>
    view.emitted.map((event) => (event._tag === "RequestedAttrs" ? { language: event.attrs.language } : event));
  const unmount = async () => {
    await view.unmount();
    mounted = undefined;
  };
  return { container, fire, updates, unmount };
}

function mockClipboard(): { written: string[]; restore: () => void } {
  const written: string[] = [];
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      writeText: (text: string) => {
        written.push(text);
        return Promise.resolve();
      },
    },
  });
  return {
    written,
    restore: () => {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else delete (navigator as unknown as Record<string, unknown>).clipboard;
    },
  };
}

describe("CodeBlockNodeView header band", () => {
  it("renders the quiet-label language picker as non-editable furniture", async () => {
    const { container } = await renderNodeView({});

    const header = container.querySelector("[data-code-header]");
    expect(header).toBeTruthy();
    expect(header?.getAttribute("contenteditable")).toBe("false");
    expect(header?.querySelector("[data-code-tile]")?.getAttribute("data-code-tile")).toBe("code");

    const select = container.querySelector('[aria-label="Code block language"]') as HTMLSelectElement;
    expect(select.className).toContain("appearance-none");
    // Lowercase mono as authored, never the old caps.
    expect(select.className).toContain("font-mono");
    expect(select.className).not.toContain("uppercase");
    // Quiet look: muted text on a transparent bg, no pill tint; the
    // --docs-code-lang-fg token is the block-hover affordance color.
    expect(select.className).toContain("text-[color:var(--docs-code-header-fg,var(--muted-foreground))]");
    expect(select.className).toContain("bg-transparent");
    expect(select.className).not.toContain("color-mix");
    expect(select.className).toContain(
      "group-hover/code:text-[color:var(--docs-code-lang-fg",
    );
    // Keyboard focus draws the shared ring.
    expect(select.className).toContain("focus-visible:outline-[color:var(--docs-focus-ring,");
    // The hover hook lives on the panel frame.
    expect(select.closest("[data-code-surface]")?.classList.contains("group/code")).toBe(true);
    const options = Array.from(select.options).map((option) => option.value);
    expect(options).toEqual(["", ...HIGHLIGHT_LANGUAGES]);
    expect(select.options[0]?.textContent).toBe("auto");
  });

  it("shows the sniffed language on the auto option and writes picks as attrs writes", async () => {
    const { container, fire, updates } = await renderNodeView({}, { text: '{"a": 1}' });

    const select = container.querySelector('[aria-label="Code block language"]') as HTMLSelectElement;
    // Auto-resolved JSON shows as the badge text.
    expect(select.options[0]?.textContent).toBe("json");

    await fire(() => fireEvent.change(select, { target: { value: "rust" } }));
    expect(updates()).toEqual([{ language: "rust" }]);
    await fire(() => fireEvent.change(select, { target: { value: "" } }));
    expect(updates()).toEqual([{ language: "rust" }, { language: null }]);
  });

  it("copies the raw stored text (the node's text) and confirms with Copied", async () => {
    const clipboard = mockClipboard();
    try {
      const { container, fire } = await renderNodeView({});

      const button = container.querySelector("[data-code-copy]")!;
      await fire(() => fireEvent.click(button));
      await waitFor(() => expect(clipboard.written).toEqual(["const a = 1;\nconst b = 2;\nconst c = a + b;"]));
      await waitFor(() => expect(button.textContent).toBe("Copied"));
    } finally {
      clipboard.restore();
    }
  });

  it("is a no-op without a Clipboard API instead of crashing", async () => {
    const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined });
    try {
      const { container, fire } = await renderNodeView({});
      await fire(() => fireEvent.click(container.querySelector("[data-code-copy]")!));
      expect(container.querySelector("[data-code-copy]")?.textContent).toBe("");
    } finally {
      if (original) Object.defineProperty(navigator, "clipboard", original);
      else delete (navigator as unknown as Record<string, unknown>).clipboard;
    }
  });
});

describe("CodeBlockNodeView shell geometry", () => {
  it("renders one gutter line per text line plus the zebra layer, all non-editable", async () => {
    const { container, fire } = await renderNodeView({}, { text: "a\nb\nc\nd" });

    const gutter = container.querySelector("[data-code-gutter]");
    expect(gutter).toBeTruthy();
    expect(gutter?.getAttribute("contenteditable")).toBe("false");
    expect(container.querySelectorAll("[data-code-gutter-line]").length).toBe(4);
    expect(
      container.querySelector('[data-code-gutter-line="4"]')?.textContent,
    ).toBe("4");
    const zebra = container.querySelector("[data-code-zebra]");
    expect(zebra).toBeTruthy();
    expect(zebra?.getAttribute("contenteditable")).toBe("false");
    expect(zebra?.className).toContain("pointer-events-none");
    // The word "sky" never appears — the accent rides --docs-code-annotation-accent.
    expect(container.innerHTML).not.toContain("sky-");
  });

  it("is a page lane the style rail's per-type layout overrides can target", async () => {
    const { container, fire } = await renderNodeView({});
    const lane = container.firstElementChild!;
    // blockLayoutOverrideCss keys its rules on this attribute pair.
    expect(lane.getAttribute("data-doc-block-type")).toBe("code");
    expect(lane.getAttribute("data-doc-lane")).toBe("code-left");
    expect(lane.className).toContain("max-w-[var(--style-code-width,88ch)]");
    // The lane wears no code typography, so its `ch` width resolves at body size.
    expect(lane.className).not.toContain("--docs-code-text-size");
  });

  it("renders annotation overlay rows behind the text on the line-height token's geometry", async () => {
    const { container, fire } = await renderNodeView(
      { annotations: [{ lines: "2-3", note: "The math." }] },
      { text: "a\nb\nc\nd" },
    );

    const rows = container.querySelectorAll<HTMLElement>("[data-code-annotation-row]");
    expect(rows.length).toBe(1);
    // The run rides two unitless vars (0-based start, line count); the row
    // classes multiply them by the line-height token — 21px by default, so
    // this run paints at top 21px / height 42px.
    expect(rows[0]?.style.getPropertyValue("--docs-code-row-start")).toBe("1");
    expect(rows[0]?.style.getPropertyValue("--docs-code-row-span")).toBe("2");
    expect(rows[0]?.className).toContain(
      "top-[calc(var(--docs-code-line-height,21px)*var(--docs-code-row-start,0))]",
    );
    expect(rows[0]?.className).toContain(
      "h-[calc(var(--docs-code-line-height,21px)*var(--docs-code-row-span,1))]",
    );
    expect(rows[0]?.className).toContain("pointer-events-none");
    // At rest the overlay is geometry only — no tint until the pair is lit.
    expect(rows[0]?.className).not.toContain("bg-");
    expect(rows[0]?.getAttribute("contenteditable")).toBe("false");
    // Matching gutter lines carry the quiet mark (positioned by `relative`);
    // no tint, no accent number yet.
    const gutterLine2 = container.querySelector('[data-code-gutter-line="2"]')!;
    expect(gutterLine2.classList.contains("relative")).toBe(true);
    expect(gutterLine2.classList.contains(RESTING_MARK)).toBe(true);
    expect(gutterLine2.className).not.toContain("bg-linear-to-b");
    expect(gutterLine2.className).not.toContain("font-semibold");
    expect(
      container.querySelector('[data-code-gutter-line="2"]')?.hasAttribute("data-annotated"),
    ).toBe(true);
    expect(
      container.querySelector('[data-code-gutter-line="3"]')?.hasAttribute("data-annotated"),
    ).toBe(true);
    expect(
      container.querySelector('[data-code-gutter-line="1"]')?.hasAttribute("data-annotated"),
    ).toBe(false);
    expect(container.querySelector('[data-code-gutter-line="1"]')!.className).not.toContain("after:");
  });

  it("renders a bare single-column code block without annotations or when all entries are malformed", async () => {
    for (const blockProps of [{}, { annotations: [] }, { annotations: [{ lines: 4 }] }]) {
      const { container, unmount } = await renderNodeView(blockProps);
      // No notes layout, no notes column, no overlays — just the panel,
      // directly inside the lane.
      expect(container.querySelector("[data-code-layout]")).toBeNull();
      expect(container.querySelector("[data-code-notes]")).toBeNull();
      expect(container.querySelector("[data-code-notes-header]")).toBeNull();
      expect(container.querySelector("[data-code-annotation-row]")).toBeNull();
      const frame = container.querySelector("[data-doc-lane]")!.firstElementChild!;
      expect(frame.getAttribute("data-code-surface")).toBe("true");
      expect(frame.className).not.toContain("--docs-code-notes-width");
      // The header keeps its subtle bottom rule even on plain blocks.
      const header = container.querySelector("[data-code-header]")!;
      expect(header.className).toContain("border-b-[length:var(--docs-code-rule-width,1px)]");
      await unmount();
    }
  });

});

describe("CodeBlockNodeView notes aside", () => {
  const ANNOTATIONS = [
    { lines: "1-2", label: "Setup", note: "Declares the inputs." },
    { lines: "3", note: "The sum." },
  ];

  it("renders the notes as a non-editable column inside the panel, beside the code", async () => {
    const { container, fire } = await renderNodeView({ annotations: ANNOTATIONS });

    const aside = container.querySelector("[data-code-notes]")!;
    expect(aside).toBeTruthy();
    expect(aside.tagName).toBe("ASIDE");
    expect(aside.getAttribute("aria-label")).toBe("Code notes");
    expect(aside.getAttribute("contenteditable")).toBe("false");
    expect(container.querySelectorAll("[data-annotation-note]").length).toBe(2);

    // Layout: lane > size-container layout > panel > [header, body grid];
    // the body grid holds [code scroll body, notes] — the notes sit INSIDE
    // the dark panel.
    const layout = container.querySelector("[data-doc-lane]")!.firstElementChild!;
    expect(layout.hasAttribute("data-code-layout")).toBe(true);
    expect(layout.className).toContain("@container");
    const frame = layout.firstElementChild!;
    expect(frame.getAttribute("data-code-surface")).toBe("true");
    const grid = frame.querySelector(":scope > [data-code-body]")!;
    expect(grid.className).toContain(
      "@min-[760px]:grid-cols-[minmax(0,1fr)_var(--docs-code-notes-width,280px)]",
    );
    const [code, notes] = Array.from(grid.children);
    expect(code?.hasAttribute("data-code-scroll")).toBe(true);
    expect(notes).toBe(aside);
    expect(aside.closest("[data-code-surface]")).toBe(frame);

    // Plain buttons at rest: no card border/background/ring and no dividers.
    for (const i of [0, 1]) {
      const note = container.querySelector(`[data-annotation-note="${i}"]`)!;
      expect(note.tagName).toBe("BUTTON");
      expect(note.className).not.toContain("border");
      expect(note.className).not.toContain("bg-");
      expect(note.className).not.toMatch(/(^| )ring-/);
    }
    // No notes header, no "Notes" label.
    expect(container.querySelector("[data-code-notes-header]")).toBeNull();
    expect(container.textContent).not.toContain("Notes");

    // Each note's head row opens with its range chip; the authored key rides in the title.
    const note0 = container.querySelector('[data-annotation-note="0"]')!;
    expect(note0.querySelector(":scope > [data-note-head]")?.firstElementChild?.getAttribute("data-range-chip")).toBe("true");
    expect(note0.querySelector("[data-range-chip]")?.textContent).toBe("L1–2");
    expect(
      container.querySelector('[data-annotation-note="1"] [data-range-chip]')?.textContent,
    ).toBe("L3");
    expect(note0.getAttribute("title")).toBe("Lines 1-2");
    expect(container.querySelector('[data-annotation-note="0"] [data-note-title]')?.textContent).toBe("Setup ");
    expect(container.querySelector('[data-annotation-note="0"] [data-note-body]')?.textContent).toBe("Declares the inputs.");
    expect(container.querySelector('[data-annotation-note="1"] [data-note-body]')?.textContent).toBe("The sum.");
  });

  it("note clicks toggle the active pair, restyle overlays + gutter, and scroll the range into view", async () => {
    const { container, fire } = await renderNodeView(
      { annotations: [{ lines: "5-6", note: "Deep note." }] },
      { text: "1\n2\n3\n4\n5\n6\n7" },
    );

    const note = container.querySelector('[data-annotation-note="0"]')!;
    const row = () => container.querySelector('[data-code-annotation-row="0"]')!;
    const gutterLine = (n: number) => container.querySelector(`[data-code-gutter-line="${n}"]`)!;
    const scroll = container.querySelector<HTMLElement>("[data-code-scroll]")!;

    await fire(() => fireEvent.click(note));
    expect(note.hasAttribute("data-active")).toBe(true);
    expect(row().hasAttribute("data-active")).toBe(true);
    // The active pair is lit: accent tint on the overlay (no ring), accent
    // numbers on its gutter lines only.
    expect(hasClasses(row(), CODE_ANNOTATION_ROW_LIT_CLASSES)).toBe(true);
    expect(row().className).not.toContain("ring");
    expect(hasClasses(gutterLine(5), CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES)).toBe(true);
    expect(hasClasses(gutterLine(6), CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES)).toBe(true);
    expect(hasClasses(gutterLine(4), CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES)).toBe(false);
    await waitFor(() => {
      // First covered line is 5 at the 21px default: (5-1)*21 - 8 = 76.
      expect(scroll.scrollTop).toBe(76);
    });

    // Clicking the active note again clears the pair.
    await fire(() => fireEvent.click(note));
    expect(note.hasAttribute("data-active")).toBe(false);
    expect(row().hasAttribute("data-active")).toBe(false);
    expect(hasClasses(row(), CODE_ANNOTATION_ROW_LIT_CLASSES)).toBe(false);
    expect(hasClasses(gutterLine(5), CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES)).toBe(false);
  });

  it("hovering a note lights its overlay transiently; mouse-leave unlights unless sticky-clicked", async () => {
    const { container, fire } = await renderNodeView(
      { annotations: [{ lines: "2-3", note: "The math." }] },
      { text: "a\nb\nc\nd" },
    );

    const note = container.querySelector('[data-annotation-note="0"]')!;
    const chip = note.querySelector("[data-range-chip]")!;
    const row = () => container.querySelector('[data-code-annotation-row="0"]')!;
    const gutterLine2 = () => container.querySelector('[data-code-gutter-line="2"]')!;

    // Rest: no tint on the overlay or the annotated gutter line.
    expect(row().className).not.toContain("bg-");
    expect(hasClasses(gutterLine2(), CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES)).toBe(false);
    expect(hasClasses(chip, RANGE_CHIP_LIT_CLASSES)).toBe(false);

    // Hover lights the pair without sticky activation: tinted overlay,
    // accent gutter line, page-ink note with a link-color chip.
    await fire(() => fireEvent.pointerEnter(note));
    expect(row().hasAttribute("data-lit")).toBe(true);
    expect(row().hasAttribute("data-active")).toBe(false);
    expect(hasClasses(row(), CODE_ANNOTATION_ROW_LIT_CLASSES)).toBe(true);
    expect(hasClasses(gutterLine2(), CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES)).toBe(true);
    expect(note.getAttribute("data-lit")).toBe("true");
    expect(hasClasses(note, CODE_NOTE_LIT_CLASSES)).toBe(true);
    expect(hasClasses(chip, RANGE_CHIP_LIT_CLASSES)).toBe(true);

    // Mouse-leave unlights when nothing is sticky.
    await fire(() => fireEvent.pointerLeave(note));
    expect(row().hasAttribute("data-lit")).toBe(false);
    expect(row().className).not.toContain("bg-");
    expect(hasClasses(gutterLine2(), CODE_GUTTER_LINE_ANNOTATED_LIT_CLASSES)).toBe(false);
    expect(note.hasAttribute("data-lit")).toBe(false);

    // Sticky click keeps it lit after the pointer leaves.
    await fire(() => fireEvent.click(note));
    await fire(() => fireEvent.pointerLeave(note));
    expect(row().hasAttribute("data-lit")).toBe(true);
    expect(row().hasAttribute("data-active")).toBe(true);
    expect(hasClasses(row(), CODE_ANNOTATION_ROW_LIT_CLASSES)).toBe(true);
    expect(hasClasses(chip, RANGE_CHIP_LIT_CLASSES)).toBe(true);
  });

});

describe("CodeBlockNodeView inside a real editor", () => {
  const DocNode = Node.create({ name: "doc", topNode: true, content: "block+" });
  const TextNode = Node.create({ name: "text", group: "inline" });
  // The wiring of node-views.ts DocCodeBlockWithView.
  const CodeWithView = DocCodeBlock.extend({
    addNodeView() {
      return makeNodeView({ name: DocCodeBlock.name, attrs: DocCodeBlockAttrs, component: CodeBlockNodeView, content: true });
    },
  });

  it("mounts the shell around the live PM contentDOM and tracks line edits", async () => {
    const element = document.createElement("div");
    document.body.append(element);
    const editor = new Editor({
      element,
      extensions: [DocNode, TextNode, EffectUiRuntime.configure({ layer: Layer.empty, context: {} }), CodeWithView],
      content: {
        type: "doc",
        content: [
          {
            type: "docCodeBlock",
            attrs: {
              blockId: "code-1",
              blockProps: { annotations: [{ lines: "2", note: "Second line." }] },
              language: "ts",
            },
            content: [{ type: "text", text: "const a = 1;\nconst b = 2;" }],
          },
        ],
      },
    });
    try {
      await waitFor(() => {
        expect(element.querySelector("[data-code-header]")).toBeTruthy();
        expect(element.querySelector("pre code [data-node-view-content-react]")).toBeTruthy();
      });
      // The editable text lives under pre>code with hard white-space (no soft wrap).
      const code = element.querySelector<HTMLElement>("pre code")!;
      expect(code.style.whiteSpace).toBe("pre");
      expect(code.textContent).toContain("const b = 2;");
      await waitFor(() => expect(element.querySelectorAll("[data-code-gutter-line]").length).toBe(2));
      expect(element.querySelector('[data-code-gutter-line="2"]')?.hasAttribute("data-annotated")).toBe(true);
      expect(element.querySelectorAll("[data-code-annotation-row]").length).toBe(1);
      expect(element.querySelector("[data-code-notes]")).toBeTruthy();

      // Appending a line re-renders the gutter from the node's new text.
      const end = editor.state.doc.content.size - 1;
      editor.commands.insertContentAt(end, "\nconst c = 3;");
      await waitFor(() => {
        expect(element.querySelectorAll("[data-code-gutter-line]").length).toBe(3);
      });
    } finally {
      editor.destroy();
      element.remove();
    }
  });
});

describe("editor decorations", () => {
  const Doc = Node.create({ name: "doc", topNode: true, content: "block+" });
  const Text = Node.create({ name: "text", group: "inline" });
  const schema = getSchema([Doc, Text, DocCodeBlock]);

  function codeBlockState(text: string, blockProps: Record<string, unknown>) {
    const doc = schema.nodeFromJSON({
      type: "doc",
      content: [
        {
          type: "docCodeBlock",
          attrs: { blockId: "code-1", blockProps, language: "ts" },
          content: [{ type: "text", text }],
        },
      ],
    });
    return EditorState.create({ schema, doc });
  }

  function decorationClasses(state: EditorState): string[] {
    return buildDecorations(state)
      .find()
      .map(
        (deco) =>
          (deco as unknown as { type: { attrs: { class?: string } } }).type.attrs.class ?? "",
      );
  }

  it("still emits hljs syntax token decorations", () => {
    const classes = decorationClasses(codeBlockState("const a = 1;", {}));
    expect(classes.length).toBeGreaterThan(0);
    expect(classes).toContain("hljs-keyword");
    expect(classes).toContain("hljs-number");
  });
});

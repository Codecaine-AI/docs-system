import { Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Effect, Queue, Schema, Stream } from "effect";
import { DocCodeBlockAttrs } from "../../editor/views/atom-node-view";
import { EditorBridge, NodeViewContent, NodeViewWrapper, events, props } from "../../editor/views/effect-ui-node-view";
import { ChevronDownIcon } from "../../effect-ui/icons";
import { docBlockLaneName, docBlockLayoutClasses } from "../../render/block-layout";
import { cn } from "../../ui/cn";
import { annotationLineRuns, parseCodeAnnotations } from "./annotations";
import { CODE_CELL_CLASSES, CODE_LANG_LABEL_CLASSES, CODE_LANG_SELECT_CLASSES } from "./classes";
import { CodeShell } from "./CodeShell";
import { descriptors } from "./descriptor";
import { HIGHLIGHT_LANGUAGES, canonicalLanguage, resolveDisplayLanguage } from "./highlight";
import { blockPlaceId } from "../../render/descriptor-helpers";

/** The code block's page lane, declared once on its read descriptor. */
const CODE_LAYOUT = descriptors.find((descriptor) => descriptor.type === "code")?.layout;

export const CodeBlockNodeViewEvents = events(DocCodeBlockAttrs);

const CodeBlockNodeViewModel = Schema.Struct({
  /** The node's text. */
  text: Schema.String,
  /** Sticky-clicked note. */
  activeIndex: Schema.NullOr(Schema.Number),
  /** Hovered note. */
  hoverIndex: Schema.NullOr(Schema.Number),
});

export const CodeBlockNodeViewMessage = UiSchema.TaggedEnum({
  ChangedNodeText: { text: Schema.String },
  PickedLanguage: { value: Schema.String },
  ClickedNote: { index: Schema.Number },
  EnteredNote: { index: Schema.Number },
  LeftNote: {},
});

/**
 * The text of the node view's node, now and after each transaction that
 * changes the node. A node view's props carry only the node's attrs, so the
 * code block reads its text (line count, copy text, sniffed language) here.
 */
const nodeText = (view: number) =>
  Subscription.make("NodeText", view, (view) =>
    Stream.callback<string, never, EditorBridge>((queue) =>
      Effect.gen(function*() {
        const { editor, views } = yield* EditorBridge;
        let last: PmNode | null = null;
        const read = () => {
          const pos = views.get(view)?.getPos();
          const node = pos === undefined ? null : editor.state.doc.nodeAt(pos);
          if (node === null || node === last) return;
          last = node;
          Queue.offerUnsafe(queue, node.textContent);
        };
        read();
        yield* Effect.acquireRelease(
          Effect.sync(() => editor.on("transaction", read)),
          () => Effect.sync(() => editor.off("transaction", read)),
        );
      })
    ).pipe(Stream.map((text) => CodeBlockNodeViewMessage.ChangedNodeText({ text }))));

const CodeBlockNodeViewDef = Html.component({
  name: "CodeBlockNodeView",
  props: props(DocCodeBlockAttrs),
  model: CodeBlockNodeViewModel,
  message: CodeBlockNodeViewMessage,
  events: CodeBlockNodeViewEvents,
});

/**
 * Editor node view for `docCodeBlock`: the same panel frame + header strip +
 * gutter shell the read surface renders (CodeShell), with the editable text
 * as the code cell (NodeViewContent inside a <pre>). All shell furniture is
 * contenteditable="false" (PM treats unknown editable children in its DOM as
 * drift); the schema's renderHTML (editor-nodes.ts, pre>code) is untouched,
 * so clipboard serialization is unaffected.
 *
 * The header's language label IS the picker — a <select> styled with the
 * quiet label classes (affordance appears on block hover only). Choosing a
 * language writes the block's `language` attr (persisted to props.language on
 * save); "auto" clears it, which falls back to highlight.ts's resolution
 * (JSON sniff, else plain) — and the "auto" option shows the sniffed language
 * when one resolves. The copy button copies the node's text (the raw stored
 * text — edit mode's WYSIWYG).
 *
 * When the block carries `props.annotations` (riding the `blockProps` attr),
 * annotated line runs show the quiet gutter mark, and the notes become a
 * notes column inside the panel beside the code (below it in a narrow block)
 * — same geometry as the read surface. Hovering a note tints its lines;
 * clicking it pins the pair and scrolls the range's first line into view;
 * clicking the active note again clears it. Clicks on the code side just
 * place the PM cursor — no pairing from there.
 */
export const CodeBlockNodeView = CodeBlockNodeViewDef.make({
  init: () => ({ text: "", activeIndex: null, hoverIndex: null }),
  update: {
    ChangedNodeText: ($, { text }) => (text === $.model.text ? $.model : $.evolve({ text })),
    PickedLanguage: ($, { value }) =>
      $.emit(CodeBlockNodeViewEvents.RequestedAttrs({ attrs: { ...$.props.attrs, language: value || null } })),
    ClickedNote: ($, { index }) => $.evolve({ activeIndex: (current) => (current === index ? null : index) }),
    EnteredNote: ($, { index }) => $.evolve({ hoverIndex: index }),
    LeftNote: ($) => $.evolve({ hoverIndex: null }),
  },
  subscriptions: ({ props }) => [nodeText(props.view)],
  view: (h, model) => {
    const { attrs, editable, view } = h.props;
    const language = attrs.language ?? "";
    const annotations = parseCodeAnnotations(attrs.blockProps?.annotations);
    const text = model.text;
    const lineCount = text.split("\n").length;
    const runs = annotations ? annotationLineRuns(lineCount, annotations) : [];
    const resolved = resolveDisplayLanguage(text, language || undefined);

    const options = [h.option.key("auto").attr("value", "").children(!language && resolved ? resolved : "auto")];
    for (const name of HIGHLIGHT_LANGUAGES) options.push(h.option.key(name).attr("value", name).children(name));
    const languageSelect = h.span.class("relative inline-flex items-center").children(
      h.select
        .attr("aria-label", "Code block language")
        .value(canonicalLanguage(language) ?? language)
        .disabled(!editable)
        .on("change", ({ value }) => CodeBlockNodeViewMessage.PickedLanguage({ value }))
        .class(cn(CODE_LANG_LABEL_CLASSES, CODE_LANG_SELECT_CLASSES))
        .children(options),
      // Picker affordance: hidden at rest, revealed on block hover alongside
      // the select's --docs-code-lang-fg text color (keeps that rail token real).
      ChevronDownIcon(h, {
        "aria-hidden": "true",
        class:
          "pointer-events-none absolute right-1 h-3 w-3 text-[color:var(--docs-code-lang-fg,var(--color-text-blue))] opacity-0 transition-opacity group-hover/code:opacity-100",
      }),
    );

    // The wrapper is the page lane, like an atom node view's (block-layout.ts):
    // `data-doc-lane` + `data-doc-block-type` let the style rail's per-type
    // Width/Justification overrides reach the code block in edit mode. The
    // frame (rendered by CodeShell, [data-code-surface]) sits one level in so a
    // `ch` lane width resolves at the doc's body size, not the code font size,
    // matching the read surface's lane > frame.
    return NodeViewWrapper(h)
      .attrs({ id: blockPlaceId(h.props.attrs.blockId), "data-doc-lane": docBlockLaneName(CODE_LAYOUT), "data-doc-block-type": "code" })
      .class(docBlockLayoutClasses(CODE_LAYOUT))
      .children(
        CodeShell(h, {
          languageLabel: resolved,
          languageSelect,
          copyText: text,
          lineCount,
          annotations,
          annotationRuns: runs,
          activeIndex: model.activeIndex,
          hoverIndex: model.hoverIndex,
          onNoteClick: (index) => CodeBlockNodeViewMessage.ClickedNote({ index }),
          onNoteHover: (index) =>
            index === null ? CodeBlockNodeViewMessage.LeftNote() : CodeBlockNodeViewMessage.EnteredNote({ index }),
          nonEditableFurniture: true,
          // NodeViewContent renders a <code> to keep the read surface's
          // pre>code shape. Its contentDOM inherits white-space, and it MUST be
          // `pre` (not the default pre-wrap): soft wrap would break the
          // one-row-per-line geometry (gutter, zebra, overlays). `hljs` gives
          // untokenized text the same plain-text color (--syntax-punctuation,
          // styles/code.css) as the read surface.
          children: [
            h.pre.class(CODE_CELL_CLASSES).children(
              NodeViewContent(h, view, "code").class("hljs block").style({ whiteSpace: "pre" }),
            ),
          ],
        }),
      );
  },
});

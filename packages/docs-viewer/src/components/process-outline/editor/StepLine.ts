import { Mount } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { ProcessOutlineNode } from "@codecaine-ai/docs-model";
import { Effect, Schema, Stream } from "effect";
import { ProcessOutlineText } from "../ProcessOutlineDocsBlock";
import { setCaretOffset } from "./caret";
import { CARET_PLACED_EVENT } from "./outline-editing";
import { pathKey, type StepPath } from "./outline-edit";

/** Shared attribute + class contract for both faces, so queries and CSS don't care which is showing. */
const LINE_CLASSES = "outline-none whitespace-pre-wrap break-words cursor-text";

/**
 * Where the caret goes when the island next takes focus. `seq` counts the
 * requests, so the same offset asked for twice is placed twice.
 */
export const CaretRequest = Schema.Struct({
  offset: Schema.Union([Schema.Number, Schema.Literal("end")]),
  seq: Schema.Number,
});
export type CaretRequest = typeof CaretRequest.Type;

/**
 * Mount for the focused line's island. The island's text is written here,
 * never as view children: once the browser owns a contenteditable's DOM,
 * drawing children into it fights the caret. `applied` is the last MODEL text
 * written into the node, so an outside change (undo, an agent edit landing
 * over SSE) is adopted only while the island has no pending local edit. A new
 * `adoptRevision` says the node view dropped the island's pending keystrokes,
 * so the model's text wins even over a drifted DOM. A new caret request
 * focuses the island and places the caret, after the text is in, and tells
 * the node view the island is ready for the keys it held.
 */
const EditLine = Mount.makeStream(
  "EditLine",
  { args: { text: Schema.String, adoptRevision: Schema.Number, caret: Schema.NullOr(CaretRequest) } },
  (element: HTMLElement, _args, changes) => {
    let applied: string | null = null;
    let adopted = 0;
    let placed = -1;
    const adopt = (text: string, adoptRevision: number) => {
      if (applied === null) {
        element.textContent = text;
        applied = text;
        adopted = adoptRevision;
        return;
      }
      // Forced adoption: the node view dropped this island's pending edit
      // because the tree moved underneath it, so the drifted DOM has to go
      // even though it does not match what we last wrote.
      if (adopted !== adoptRevision) {
        adopted = adoptRevision;
        if (element.textContent !== text) element.textContent = text;
        applied = text;
        if (element.ownerDocument.activeElement === element) setCaretOffset(element, "end");
        return;
      }
      if (text === applied) return;
      // The model moved. Adopt it only when the island still shows what we last
      // wrote (no uncommitted keystrokes); otherwise just re-baseline once the
      // island's own edit has come back through the model.
      if (element.textContent === applied) {
        element.textContent = text;
        applied = text;
      } else if (element.textContent === text) {
        applied = text;
      }
    };
    return changes.pipe(
      Stream.tap(({ text, adoptRevision, caret }) =>
        Effect.sync(() => {
          adopt(text, adoptRevision);
          if (caret === null || caret.seq === placed) return;
          placed = caret.seq;
          element.focus();
          setCaretOffset(element, caret.offset);
          // The node view holds keys typed while this island was on its way.
          element.dispatchEvent(new CustomEvent(CARET_PLACED_EVENT, { bubbles: true }));
        })
      ),
      Stream.drain,
    );
  },
);

export type StepLineProps = {
  readonly node: ProcessOutlineNode;
  readonly path: StepPath;
  /** True while this step is the one being hand-edited (raw text, backticks visible). */
  readonly focused: boolean;
  /** True while this step is inside the current LINE RANGE — the per-line selection highlight. */
  readonly selected: boolean;
  /**
   * Bumped by the node view when an edit from OUTSIDE invalidated whatever the
   * island is holding (see `EditLine`).
   */
  readonly adoptRevision: number;
  /** The caret the focused island places, or null. */
  readonly caret: CaretRequest | null;
};

/**
 * One step's text, in the two faces hand-editing needs:
 *
 * - UNFOCUSED — the read surface's exact inline rendering (backtick chips,
 *   loop keywords) in a span tagged with the step's path. It listens for
 *   nothing: the node view hit-tests every pointer event on the whole block in
 *   one place (line-hit.ts), because a click in the padding beside this span
 *   has to land a caret here just the same.
 * - FOCUSED — a plaintext contenteditable island showing the RAW text with the
 *   backticks visible, which is what makes chips editable at all: the chip
 *   markup is `\`` characters in the step's text, and you retype them like any
 *   other character. Blurring re-renders the line as chips. Its keys, input
 *   and blur reach the node view's `EditOutline` mount, which listens on the
 *   whole block.
 *
 * The two faces have distinct keys, so the swap makes a fresh element: the
 * island's text node is written by its mount, and reusing one element across
 * the swap would leave that text beside the chips.
 */
export const StepLine = <M>(h: Html.H<M>, { node, path, focused, selected, adoptRevision, caret }: StepLineProps) => {
  const key = pathKey(path);
  if (!focused) {
    return h.span
      .key("read")
      .class(LINE_CLASSES)
      .attrs({
        "data-process-outline-step": key,
        "data-process-outline-step-editing": "false",
        // Present ONLY while selected, so the edit DOM of an untouched outline
        // stays exactly what it was.
        "data-process-outline-step-selected": selected ? "true" : undefined,
      })
      .children(ProcessOutlineText(h, node.text));
  }
  return h.span
    .key("edit")
    .class(LINE_CLASSES)
    .attrs({
      contenteditable: "true",
      role: "textbox",
      "aria-label": `Step ${key}`,
      "data-process-outline-step": key,
      "data-process-outline-step-editing": "true",
    })
    .onMount(EditLine({ text: node.text, adoptRevision, caret }));
};

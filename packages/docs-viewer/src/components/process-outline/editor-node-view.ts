import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { ProcessOutlineNode, ProcessOutlineStep } from "@codecaine-ai/docs-model";
import { Effect, Option, Queue, Schema, Stream } from "effect";
import { isRecord } from "../../editor/core/node-helpers";
import { AtomNodeViewEvents, AtomNodeViewProps } from "../../editor/views/atom-node-view";
import { EditorBridge, NodeViewWrapper } from "../../editor/views/effect-ui-node-view";
// The process outline swaps in this editable view INSTEAD of the shared
// AtomBlockView, so it has to claim its page lane itself — the same wide-data
// lane its registry descriptor declares for the read surface (block-layout.ts).
import { WIDE_LEFT_BLOCK_LAYOUT, docBlockLaneName, docBlockLayoutClasses } from "../../render/block-layout";
import { blockAttrs } from "../../render/descriptor-helpers";
import { ProcessOutlineDocsBlock, type ProcessOutlineEditHooks } from "./ProcessOutlineDocsBlock";
import { holdRangeSelection } from "./editor/caret";
import { LineRange, rangeKeys, rangePaths, serializeRange } from "./editor/line-range";
import { attachOutlineEditing } from "./editor/outline-editing";
import { CaretTarget, StepPath, pathKey, readNodesFromProps, readStepsFromProps, samePath } from "./editor/outline-edit";
import { StepLine } from "./editor/StepLine";

// The props a node's attrs carry, compared by identity: an attrs object that
// comes back is this view's own edit, any other is an outside one.
const BlockProps = Schema.declare((value: unknown): value is Record<string, unknown> => isRecord(value), {
  toEquivalence: () => (a, b) => a === b,
});

const CaretOffset = Schema.Union([Schema.Number, Schema.Literal("end")]);

export const ProcessOutlineNodeViewMessage = UiSchema.TaggedEnum({
  CommittedPlan: { blockProps: BlockProps, caret: Schema.Union([CaretTarget, Schema.Literal("keep"), Schema.Literal("clear")]) },
  FocusedLine: { path: StepPath, offset: CaretOffset },
  SelectedLines: { range: LineRange },
  ClearedRange: {},
  BlurredLine: { path: StepPath },
  PressedEscape: {},
  PressedHistoryKey: { action: Schema.Literals(["undo", "redo"]) },
  DroppedStaleText: {},
});
export type ProcessOutlineNodeViewMessage = typeof ProcessOutlineNodeViewMessage.Type;
const Message = ProcessOutlineNodeViewMessage;

/**
 * The two selection states, mutually exclusive by construction: a caret in ONE
 * line (`focusedPath`, and the `caret` its island places once), or a RANGE of
 * whole lines. Both mean "the user is working inside this block", which is
 * what the block-selection wash keys off. `adoptRevision` counts the outside
 * edits that invalidated the focused island's keystrokes. `historyRevision`
 * counts the undos and redos asked for here, from the first one on.
 */
const ProcessOutlineNodeViewModel = Schema.Struct({
  focusedPath: Schema.NullOr(StepPath),
  range: Schema.NullOr(LineRange),
  caret: Schema.NullOr(Schema.Struct({ path: StepPath, offset: CaretOffset, seq: Schema.Number })),
  caretSeq: Schema.Number,
  adoptRevision: Schema.Number,
  historyRevision: Schema.optionalKey(Schema.Number),
});
type ProcessOutlineNodeViewModel = typeof ProcessOutlineNodeViewModel.Type;

/**
 * Mount for the node view's root: in-place editing of the outline
 * (outline-editing.ts). Its listeners live as long as the root; each render's
 * props, caret line and range reach it as args, and what the user does comes
 * back as messages.
 */
const EditOutline = Mount.makeStream(
  "EditOutline",
  {
    args: {
      view: Schema.Number,
      blockProps: BlockProps,
      focusedPath: Schema.NullOr(StepPath),
      range: Schema.NullOr(LineRange),
      historyRevision: Schema.Number,
    },
  },
  (root: HTMLElement, args, changes) =>
    Stream.callback<ProcessOutlineNodeViewMessage>((queue) =>
      Effect.gen(function*() {
        const send = (message: ProcessOutlineNodeViewMessage) => void Queue.offerUnsafe(queue, message);
        const editing = yield* Effect.acquireRelease(
          Effect.sync(() =>
            attachOutlineEditing(root, args, {
              committed: (blockProps, caret) => send(Message.CommittedPlan({ blockProps, caret })),
              focusedLine: (path, offset) => send(Message.FocusedLine({ path, offset })),
              selectedLines: (range) => send(Message.SelectedLines({ range })),
              clearedRange: () => send(Message.ClearedRange()),
              blurredLine: (path) => send(Message.BlurredLine({ path })),
              pressedEscape: () => send(Message.PressedEscape()),
              pressedHistoryKey: (action) => send(Message.PressedHistoryKey({ action })),
              droppedStaleText: () => send(Message.DroppedStaleText()),
            })
          ),
          (editing) => Effect.sync(editing.detach),
        );
        // A test can mount the component with no editor around it.
        const bridge = Option.getOrUndefined(yield* Effect.serviceOption(EditorBridge));
        const registered = bridge?.views.get(args.view);
        if (registered) {
          registered.takePending = editing.takePending;
          yield* Effect.addFinalizer(() => Effect.sync(() => void (registered.takePending = undefined)));
        }
        yield* Effect.forkScoped(Stream.runForEach(changes, (state) => Effect.sync(() => editing.rendered(state))));
      })
    ),
);

/** Mount for the line-range holder: it holds focus and a live selection of its text while the range lives. */
const HoldRangeSelection = Mount.makeStream(
  "HoldRangeSelection",
  { args: { text: Schema.String, range: LineRange } },
  (holder: HTMLElement, _args, changes) =>
    changes.pipe(Stream.tap(() => Effect.sync(() => holdRangeSelection(holder))), Stream.drain),
);

const EMPTY_PROPS: Record<string, unknown> = {};
// The tree a props object stands for, read once per object: a render that only
// moves the caret reads nothing.
const stepsCache = new WeakMap<Record<string, unknown>, ProcessOutlineStep[]>();
const nodesCache = new WeakMap<Record<string, unknown>, ProcessOutlineNode[]>();
const cached = <A>(cache: WeakMap<Record<string, unknown>, A>, props: Record<string, unknown>, read: (props: Record<string, unknown>) => A) => {
  const known = cache.get(props);
  if (known !== undefined) return known;
  const made = read(props);
  cache.set(props, made);
  return made;
};

const RANGE_HOLDER_STYLE = {
  position: "fixed",
  top: "0",
  left: "0",
  width: "1px",
  height: "1px",
  opacity: "0",
  overflow: "hidden",
  pointerEvents: "none",
} as const;

/**
 * Editor node view for `docProcessOutline`: the same rail the read surface
 * draws, edited like a bullet list. Only the step LINES change — the tree,
 * the rail geometry, the note cards and every `data-process-outline-*`
 * attribute come from `ProcessOutlineDocsBlock` itself, through its optional
 * `edit` hooks, so read mode and edit mode can never drift apart.
 *
 * The keys, pointing and line ranges are outline-editing.ts's (its table
 * lists them). Transport is the editor's existing pipeline, not a second
 * one: the folded result of a plan lands in ONE `RequestedAttrs`, which the
 * host writes as one transaction, `convert.ts` diffs into a single
 * `updateBlock` op, and ProseMirror's history records as a single undo step.
 */
export const ProcessOutlineNodeView = Html.component({
  name: "ProcessOutlineNodeView",
  props: AtomNodeViewProps,
  model: ProcessOutlineNodeViewModel,
  message: ProcessOutlineNodeViewMessage,
  events: AtomNodeViewEvents,
}).make({
  init: () => ({ focusedPath: null, range: null, caret: null, caretSeq: 0, adoptRevision: 0 }),
  update: {
    CommittedPlan: ($, { blockProps, caret }) => {
      const write = AtomNodeViewEvents.RequestedAttrs({ attrs: { ...$.props.attrs, blockProps } });
      if (caret === "keep") return $.emit(write);
      if (caret === "clear") return $.evolve({ focusedPath: null, caret: null }).emit(write);
      // A plan that repositions the caret rewrote the line under the island
      // (a stripped marker, a split, a re-parent). The island holds the text
      // the user typed, which may equal the PREVIOUS model text — so its own
      // "did the model move?" check cannot see the change. Tell it directly.
      const seq = $.model.caretSeq + 1;
      return $.evolve({
        focusedPath: caret.path,
        caret: { path: caret.path, offset: caret.offset, seq },
        caretSeq: seq,
        adoptRevision: (revision) => revision + 1,
      }).emit(write);
    },
    FocusedLine: ($, { path, offset }) => {
      const seq = $.model.caretSeq + 1;
      return $.evolve({ focusedPath: path, caret: { path, offset, seq }, caretSeq: seq, range: null });
    },
    SelectedLines: ($, { range }) => $.evolve({ focusedPath: null, caret: null, range }),
    ClearedRange: ($) => $.evolve({ range: null }),
    BlurredLine: ($, { path }) => (samePath($.model.focusedPath, path) ? $.evolve({ focusedPath: null, caret: null }) : $.model),
    PressedEscape: ($) =>
      $.evolve({ focusedPath: null, caret: null, range: null }).emit(AtomNodeViewEvents.RequestedEditorAction({ action: "focus" })),
    PressedHistoryKey: ($, { action }) =>
      $.evolve({ range: null, historyRevision: ($.model.historyRevision ?? 0) + 1 }).emit(AtomNodeViewEvents.RequestedEditorAction({ action })),
    DroppedStaleText: ($) => $.evolve({ adoptRevision: (revision) => revision + 1 }),
  },
  view: (h, model) => {
    const { attrs, editable, node } = h.props;
    const blockId = attrs.blockId ?? "";
    const blockProps = attrs.blockProps ?? EMPTY_PROPS;
    const nodes = cached(nodesCache, blockProps, readNodesFromProps);
    const committedSteps = cached(stepsCache, blockProps, readStepsFromProps);
    const selectedPaths = rangePaths(committedSteps, model.range);
    const selectedKeys = rangeKeys(selectedPaths);

    const edit: ProcessOutlineEditHooks<ProcessOutlineNodeViewMessage> | undefined = editable
      ? {
        renderLine: (h, stepNode, path) =>
          StepLine(h, {
            node: stepNode,
            path,
            focused: samePath(model.focusedPath, path),
            selected: selectedKeys.has(pathKey(path)),
            adoptRevision: model.adoptRevision,
            caret: model.caret !== null && samePath(model.caret.path, path)
              ? { offset: model.caret.offset, seq: model.caret.seq }
              : null,
          }),
        // An empty outline needs one way in; pressing the placeholder seeds
        // the first root step and drops the caret into it (outline-editing.ts).
        renderEmpty: (h) =>
          h.div
            .class("docs-process-outline__empty cursor-text")
            .attrs({
              "data-process-outline-empty": "true",
              "data-process-outline-seed": "true",
              role: "button",
              tabindex: "0",
            })
            .children("empty process outline — no steps yet"),
      }
      : undefined;

    const block = { id: blockId, type: "process-outline" as const, props: blockProps, children: [] };
    const working = model.focusedPath !== null || model.range !== null;
    const rangeText = model.range ? serializeRange(committedSteps, model.range) : "";

    const wrapper = NodeViewWrapper(h)
      .attrs({
        "data-doc-node": node,
        "data-doc-lane": docBlockLaneName(WIDE_LEFT_BLOCK_LAYOUT),
        "data-doc-block-type": "process-outline",
        // The outline is an ATOM that is edited IN PLACE, so ProseMirror would
        // answer a click inside it with a NodeSelection on the WHOLE block, and
        // the generic block-selection wash (docs-workbench index.css) would then
        // paint over the outline for the entire edit. The EditOutline mount
        // stops those clicks from reaching ProseMirror at all; this flag is the
        // second line of defence, saying "the user is working inside this block,
        // not holding it" for a selection that arrived some other way (a
        // keyboard selection, an undo). Written on the child of the element PM
        // puts .ProseMirror-selectednode on, and true for a LINE RANGE too — a
        // range is a selection of steps, not of the block.
        "data-process-outline-editing": working ? "true" : "false",
        contenteditable: "false",
      })
      .class(docBlockLayoutClasses(WIDE_LEFT_BLOCK_LAYOUT));

    return (editable
      ? wrapper.onMount(EditOutline({ view: h.props.view, blockProps, focusedPath: model.focusedPath, range: model.range, historyRevision: model.historyRevision ?? 0 }))
      : wrapper).children(
        // Same wrapper attrs the registry descriptor emits, so anything that
        // LOCATES blocks by id works over the editor's DOM too.
        h.div.attrs(blockAttrs(block)).children(ProcessOutlineDocsBlock(h, { id: blockId, steps: nodes, edit })),
        model.range
          ? h.span
            .attrs({
              contenteditable: "true",
              role: "textbox",
              "aria-label": "Selected steps",
              "data-process-outline-range": "true",
              "data-process-outline-range-lines": String(selectedPaths.length),
            })
            // Off-screen but REAL: it holds focus and a live DOM selection so the
            // browser fires copy/cut, and 1px/fixed/transparent so it can never
            // shift the page or show up.
            .style(RANGE_HOLDER_STYLE)
            .onMount(HoldRangeSelection({ text: rangeText, range: model.range }))
            .children(rangeText)
          : null,
      );
  },
});

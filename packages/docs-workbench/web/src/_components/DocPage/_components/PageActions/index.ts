import { Mount, UiSchema } from "@effect/ui";
import { BrowserHost, Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { SparklesIcon } from "../../../../../../../docs-viewer/src/effect-ui/icons";
import { Fragment } from "../../../../../../../docs-viewer/src/effect-ui/view";
import { DocEditorSaveStateData } from "../../../../../../../docs-viewer/src/editor/DocEditor";
import { PlainIcon } from "../../../../_lib/icons";
import { byIdentity, WorkbenchMode } from "../../types";
import { Undo2Icon } from "./icons";

/**
 * The page's actions in the shell topbar (App's action slot): the save
 * indicator, the undo notice and button, and the AI panel toggle. They live
 * outside the page transition, so a page change keeps one set of buttons
 * (and the focus on them) instead of fading a second set in.
 */

export const PageActionsProps = Schema.Struct({
  mode: WorkbenchMode,
  saveState: DocEditorSaveStateData,
  undoNotice: Schema.NullOr(Schema.String),
  /** A save recorded an undoable patch. */
  canUndo: Schema.Boolean,
  isUndoing: Schema.Boolean,
  labPanelHidden: Schema.Boolean,
  sidePeekOpen: Schema.Boolean,
  labPanelVisible: Schema.Boolean,
});
export type PageActionsProps = typeof PageActionsProps.Type;

export const PageActionsEvents = UiSchema.TaggedEnum({
  /** "Undo last save". */
  RequestedUndo: {},
  /** The AI panel toggle: the mode it asks for. */
  RequestedMode: { mode: WorkbenchMode },
});
export type PageActionsEvents = typeof PageActionsEvents.Type;

export const PageActionsMessage = UiSchema.TaggedEnum({
  ClickedUndo: {},
  ClickedLabToggle: {},
});

const PageActionsDef = Html.component({
  name: "PageActions",
  props: PageActionsProps,
  model: Schema.Null,
  message: PageActionsMessage,
  events: PageActionsEvents,
});

/** The actions as siblings: their host element is the topbar slot. */
export const PageActions = PageActionsDef.make({
  init: () => null,
  update: {
    ClickedUndo: ($) => $.emit(PageActionsEvents.RequestedUndo()),
    ClickedLabToggle: ($) => $.emit(PageActionsEvents.RequestedMode({ mode: $.props.labPanelHidden ? "annotate" : "edit" })),
  },
  view: (h) => {
    const { mode, saveState, undoNotice, canUndo, isUndoing, labPanelHidden, sidePeekOpen, labPanelVisible } = h.props;
    const toggleLabel = labPanelHidden ? "Show AI panel" : "Hide AI panel";
    return Fragment(h, {
      slots: {
        children: [
          mode === "edit"
            ? h.span
              .key("save-state")
              .attrs({ "data-docs-save-state": saveState, "aria-live": "polite" })
              .class("whitespace-nowrap text-ui-xs text-muted-foreground")
              .children(saveState === "saving" ? "Saving…" : saveState === "saved" ? "Saved" : "Not saved")
            : null,
          undoNotice
            ? h.span
              .key("undo-notice")
              .attr("data-docs-undo-notice", "")
              .class("whitespace-nowrap text-ui-xs text-muted-foreground")
              .children(undoNotice)
            : null,
          canUndo
            ? h.button
              .key("undo")
              .attrs({ type: "button", "data-docs-undo": "" })
              .disabled(isUndoing)
              .class("ds-shell-button")
              .on("click", PageActionsMessage.ClickedUndo())
              .children(PlainIcon(Undo2Icon(h, { "aria-hidden": "true" })), isUndoing ? "Undoing..." : "Undo last save")
            : null,
          h.button
            .key("lab-toggle")
            .attrs({
              type: "button",
              "data-docs-lab-toggle": "",
              "aria-label": toggleLabel,
              title: sidePeekOpen ? "Close the document preview to use the AI panel" : toggleLabel,
              "aria-expanded": labPanelVisible ? "true" : "false",
              "aria-pressed": labPanelVisible ? "true" : "false",
            })
            .disabled(sidePeekOpen)
            .class("ds-shell-icon-button")
            .on("click", PageActionsMessage.ClickedLabToggle())
            .children(PlainIcon(SparklesIcon(h, { "aria-hidden": "true" }))),
        ],
      },
    });
  },
});

const ElementData = byIdentity((value: unknown): value is HTMLElement =>
  typeof HTMLElement !== "undefined" && value instanceof HTMLElement
);

/**
 * Renders the page actions in the topbar slot, an element outside the page's
 * tree: a root of their own in that element, for as long as the page shows
 * them. New props reach the root without remounting it. Its events come back
 * as the mount's results.
 */
let rootKeys = 0;

const RenderPageActions = Mount.makeStream(
  "RenderPageActions",
  { args: { target: ElementData, actions: PageActionsProps } },
  (_node: HTMLElement, args, changes) =>
    Stream.callback<PageActionsEvents>(Effect.fnUntraced(function*(queue) {
      const root = yield* BrowserHost.mountEffect(PageActions, args.actions, args.target, {
        head: false,
        // Each root's own key: the root of the previous slot may still be closing.
        key: `docs-page-actions-${++rootKeys}`,
        onEmit: (event: PageActionsEvents) => void Queue.offerUnsafe(queue, event),
      });
      yield* Stream.runForEach(changes, (next) => Effect.sync(() => root.setProps(next.actions))).pipe(Effect.forkScoped);
    })),
);

// A key per slot element: a new slot is a new portal, whose mount renders there.
const slotKeys = new WeakMap<HTMLElement, number>();
let lastSlotKey = 0;
const slotKey = (target: HTMLElement): number => {
  let key = slotKeys.get(target);
  if (key === undefined) slotKeys.set(target, (key = ++lastSlotKey));
  return key;
};

/**
 * Where the page puts its actions: an empty, hidden element that carries the
 * RenderPageActions mount. `onEvent` maps the actions' events to the page's
 * messages.
 */
export const PageActionsPortal = <M>(
  h: Html.H<M>,
  options: { readonly target: HTMLElement; readonly actions: PageActionsProps; readonly onEvent: (event: PageActionsEvents) => M },
) =>
  h.span
    .key(`page-actions:${slotKey(options.target)}`)
    .attr("hidden", "")
    .attr("data-docs-page-actions-portal", "")
    .onMount(RenderPageActions({ target: options.target, actions: options.actions }).pipe(Mount.map(options.onEvent)));

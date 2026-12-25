import { Command, Mount, UiSchema, type UiStruct } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { tableCellToPlainText, type TableCell } from "@codecaine-ai/docs-model";
import { Duration, Effect, Queue, Schema, Stream } from "effect";
import { isRecord } from "../../editor/core/node-helpers";
import { followFloating, menuMiddleware } from "../../editor/menus/floating";
import { AtomNodeViewEvents, AtomNodeViewProps, type DocAtomAttrs } from "../../editor/views/atom-node-view";
import { EditorBridge, NodeViewWrapper } from "../../editor/views/effect-ui-node-view";
// The structured table swaps in this editable view INSTEAD of the shared
// AtomBlockView, so it has to claim its page lane itself — same wide-data lane
// its registry descriptor declares for the read surface (block-layout.ts).
import { WIDE_LEFT_BLOCK_LAYOUT, docBlockLaneName, docBlockLayoutClasses } from "../../render/block-layout";
import { TableCellValue, isTableCellValue } from "./cell-content";
import { STRUCTURED_TABLE_LABEL } from "./StructuredTableDocsBlock";
import { AddBar, AddButtons, ADD_BAR_TOOLTIP_DELAY_MS } from "./editor/AddButtons";
import { applyAddDrag } from "./editor/add-drag";
import { AddDragPreview } from "./editor/AddDragPreview";
import {
  BIRTH_FLASH_FALLBACK_MS,
  BirthFlash,
  columnsFlashRange,
  rowsFlashRange,
  type FlashRange,
} from "./editor/BirthFlash";
import { DragPreview } from "./editor/DragPreview";
import { DragRegionOverlay, DropIndicator } from "./editor/DropIndicator";
import { takePendingCellEdits, type FlushedCellEdit } from "./editor/EditableCell";
import { FocusNotches } from "./editor/FocusNotches";
import {
  AddDragState,
  Axis,
  FlashState,
  FurnitureGeometry,
  HandleMenuState,
  NO_GEOMETRY,
  PendingFocus,
  ReorderDragState,
  TableSelection,
  trackFurniture,
} from "./editor/furniture";
import { CellPosition, HEADER_ROW, gapPosition, type Rect } from "./editor/geometry";
import { HandleMenu, handleMenuItems } from "./editor/HandleMenu";
import { ColumnHandle, RowHandle } from "./editor/Handles";
import {
  addColumn,
  addRow,
  moveColumn,
  moveRow,
  normalizeTable,
  updateCell,
  updateHeader,
  type TableData,
} from "./editor/mutations";
import { SelectionOverlay } from "./editor/SelectionOverlay";
import { TableDataValue, TableGrid } from "./editor/TableGrid";
import { TABLE_SECTION_CLASSES } from "./table-classes";
import { blockPlaceId } from "../../render/descriptor-helpers";

/**
 * How far the pills sit outside the table edge, themed via the structured-table
 * token file (larger = the column pill rides higher / the row pill further
 * left). Consumed as a CSS calc() in the inline position styles — never read
 * back into JS — so the rail slider retunes it live. The fallback must match
 * the semantic.css default.
 */
const HANDLE_OFFSET_CALC = "calc(-1 * var(--docs-table-handle-offset, 12px))";
/**
 * The row pill's left edge: the themed offset plus 8 px, so at the default
 * 12 px the 16 px pill sits wholly outside the table with a 4 px gap
 * (-20..-4) instead of covering the table's left edge. The block's drag grip
 * shares that strip, so the grid marks its body rows and the row pill
 * `data-docs-grip-hide` and the grip stays hidden while a row pill can show
 * (editor/views/drag-handle.ts).
 */
const ROW_HANDLE_OFFSET_CALC = "calc(-1 * var(--docs-table-handle-offset, 12px) - 8px)";
/** Grace period before the handles fade after the pointer leaves the grid, so they can be reached. */
const HANDLE_LINGER_MS = 150;

const EMPTY_TABLE: TableData = { columns: [], rows: [] };

// ---------------------------------------------------------------------------
// The table data of the node's attrs
// ---------------------------------------------------------------------------

type ParsedTable = { readonly title: string | undefined; readonly data: TableData };

const blockPropsOf = (attrs: DocAtomAttrs): Record<string, unknown> =>
  isRecord(attrs.blockProps) ? attrs.blockProps : {};

function parseTableProps(props: Record<string, unknown>): ParsedTable | null {
  const { columns, rows } = props;
  if (!Array.isArray(columns) || columns.length === 0) return null;
  if (!columns.every(isTableCellValue)) return null;
  if (!Array.isArray(rows)) return null;
  if (!rows.every((row): row is TableCell[] => Array.isArray(row) && row.every(isTableCellValue))) return null;
  return {
    title: typeof props.title === "string" ? props.title : undefined,
    data: normalizeTable({ columns, rows }),
  };
}

// One parse per blockProps object, so a render that keeps the attrs keeps the
// data's identity, and the grid does not render again.
const parsedTables = new WeakMap<object, ParsedTable | null>();
const parsedOf = (attrs: DocAtomAttrs): ParsedTable | null => {
  const props = attrs.blockProps;
  if (!isRecord(props)) return null;
  const known = parsedTables.get(props);
  if (known !== undefined) return known;
  const parsed = parseTableProps(props);
  parsedTables.set(props, parsed);
  return parsed;
};

/** The blockProps a local commit was made against: compared by identity. */
const BlockPropsRef = Schema.declare(
  (value: unknown): value is Record<string, unknown> | null => value === null || isRecord(value),
  { toEquivalence: () => (a, b) => a === b },
);

// ---------------------------------------------------------------------------
// Model and messages
// ---------------------------------------------------------------------------

const Hover = Schema.Struct({ hoverRow: Schema.NullOr(Schema.Number), hoverCol: Schema.NullOr(Schema.Number) });
type Hover = typeof Hover.Type;
const EMPTY_HOVER: Hover = { hoverRow: null, hoverCol: null };

const FlushedEdit = Schema.NullOr(Schema.Struct({ row: Schema.Number, col: Schema.Number, value: TableCellValue }));

const StructuredTableNodeViewModel = Schema.Struct({
  /**
   * The latest committed table data, ahead of the node's attrs until the
   * commit lands: every mutation reads THIS, so a flushed cell edit and the
   * structural op that follows it compose instead of the second dropping the
   * first. It holds only while the attrs are still the ones it was made
   * against (`basis`); new attrs, such as an undo, win, and end it.
   */
  local: Schema.NullOr(Schema.Struct({ basis: BlockPropsRef, data: TableDataValue })),
  /** Counts the undos and redos asked for in a cell (TableGrid's `historyRevision`). */
  historyRevision: Schema.Number,
  /** The hovered cell, as the grid reports it. */
  hover: Hover,
  /** The hover the handles follow: it lingers after the pointer leaves the grid, so the off-edge pills stay reachable. */
  lingerHover: Hover,
  lingerToken: Schema.Number,
  handleHovered: Schema.Boolean,
  selection: Schema.NullOr(TableSelection),
  menu: Schema.NullOr(HandleMenuState),
  focusedCell: Schema.NullOr(CellPosition),
  flash: Schema.NullOr(FlashState),
  flashToken: Schema.Number,
  pendingFocus: Schema.NullOr(PendingFocus),
  focusToken: Schema.Number,
  drag: Schema.NullOr(ReorderDragState),
  addDrag: Schema.NullOr(AddDragState),
  /** The add bar whose dwell tooltip is armed or open. */
  tooltip: Schema.NullOr(Schema.Struct({ bar: AddBar, open: Schema.Boolean })),
  tooltipToken: Schema.Number,
  geometry: FurnitureGeometry,
});
type StructuredTableNodeViewModel = typeof StructuredTableNodeViewModel.Type;

export const StructuredTableNodeViewMessage = UiSchema.TaggedEnum({
  CommittedGridHeader: { col: Schema.Number, value: TableCellValue },
  CommittedGridCell: { row: Schema.Number, col: Schema.Number, value: TableCellValue },
  HoveredGridCell: { row: Schema.Number, col: Schema.Number },
  LeftGrid: {},
  FocusedGridCell: { row: Schema.Number, col: Schema.Number },
  BlurredGridCell: {},
  RequestedUndoGrid: {},
  RequestedRedoGrid: {},
  EnteredHandle: {},
  LeftHandle: {},
  EnteredAddBar: { bar: AddBar },
  LeftAddBar: { bar: AddBar },
  PressedAddBar: { bar: AddBar },
  CompletedWaitBeforeHandlesFade: { token: Schema.Number },
  CompletedWaitBeforeTooltip: { token: Schema.Number },
  CompletedWaitBeforeFlashEnds: { token: Schema.Number },
  ChangedBlockProps: {},
  MeasuredFurniture: { geometry: FurnitureGeometry },
  ClickedHandle: { axis: Axis, index: Schema.Number },
  MovedReorderDrag: { drag: ReorderDragState },
  EndedReorderDrag: {},
  DroppedReorderDrag: { axis: Axis, from: Schema.Number, to: Schema.Number, flushed: FlushedEdit },
  ClickedAddBar: { axis: Axis, flushed: FlushedEdit },
  MovedAddDrag: { drag: AddDragState },
  EndedAddDrag: {},
  ReleasedAddDrag: { axis: Axis, net: Schema.Number, flushed: FlushedEdit },
  ClickedAddBoth: { flushed: FlushedEdit },
  PickedMenuItem: { index: Schema.Number, flushed: FlushedEdit },
  DismissedMenu: {},
  EndedBirthFlash: { token: Schema.Number },
});
type StructuredTableNodeViewMessage = typeof StructuredTableNodeViewMessage.Type;
const Message = StructuredTableNodeViewMessage;

// ---------------------------------------------------------------------------
// Commands and Mounts
// ---------------------------------------------------------------------------

export const WaitBeforeHandlesFade = Command.make(
  "WaitBeforeHandlesFade",
  { args: { token: Schema.Number }, mode: "switch" },
  ({ token }) =>
    Effect.sleep(Duration.millis(HANDLE_LINGER_MS)).pipe(
      Effect.as(Message.CompletedWaitBeforeHandlesFade({ token })),
    ),
);

const WaitBeforeTooltip = Command.make(
  "WaitBeforeTooltip",
  { args: { token: Schema.Number }, mode: "switch" },
  ({ token }) =>
    Effect.sleep(Duration.millis(ADD_BAR_TOOLTIP_DELAY_MS)).pipe(Effect.as(Message.CompletedWaitBeforeTooltip({ token }))),
);

const WaitBeforeFlashEnds = Command.make(
  "WaitBeforeFlashEnds",
  { args: { token: Schema.Number }, mode: "switch" },
  ({ token }) =>
    Effect.sleep(Duration.millis(BIRTH_FLASH_FALLBACK_MS)).pipe(
      Effect.as(Message.CompletedWaitBeforeFlashEnds({ token })),
    ),
);

/**
 * The overlay furniture of the surface (editor/furniture.ts): the handle and
 * add-bar pointer sessions, the menu's item clicks and dismissal, the birth
 * flash's end and every measure against the surface. Its args are the state
 * that decides what to measure; each report comes back as a message.
 */
const TrackTableFurniture = Mount.makeStream(
  "TrackTableFurniture",
  {
    args: {
      view: Schema.Number,
      furniture: Schema.Boolean,
      blockProps: BlockPropsRef,
      data: TableDataValue,
      handleCol: Schema.NullOr(Schema.Number),
      handleRow: Schema.NullOr(Schema.Number),
      selection: Schema.NullOr(TableSelection),
      focusedCell: Schema.NullOr(CellPosition),
      drag: Schema.NullOr(Schema.Struct({ axis: Axis, index: Schema.Number })),
      addDrag: Schema.NullOr(Axis),
      menu: Schema.NullOr(HandleMenuState),
      flash: Schema.NullOr(FlashState),
      pendingFocus: Schema.NullOr(PendingFocus),
    },
  },
  (surface: HTMLElement, initial, changes) =>
    Stream.callback<StructuredTableNodeViewMessage, never, EditorBridge>((queue) =>
      Effect.gen(function*() {
        const { editor, views } = yield* EditorBridge;
        const send = (message: StructuredTableNodeViewMessage) => void Queue.offerUnsafe(queue, message);
        const furniture = yield* Effect.acquireRelease(
          Effect.sync(() =>
            trackFurniture(surface, initial, {
              changedBlockProps: () => send(Message.ChangedBlockProps()),
              measured: (geometry) => send(Message.MeasuredFurniture({ geometry })),
              pressedAddBar: (bar) => send(Message.PressedAddBar({ bar })),
              clickedHandle: (axis, index) => send(Message.ClickedHandle({ axis, index })),
              movedReorderDrag: (drag) => send(Message.MovedReorderDrag({ drag })),
              endedReorderDrag: () => send(Message.EndedReorderDrag()),
              droppedReorderDrag: (axis, from, to, flushed) =>
                send(Message.DroppedReorderDrag({ axis, from, to, flushed })),
              clickedAddBar: (axis, flushed) => send(Message.ClickedAddBar({ axis, flushed })),
              movedAddDrag: (drag) => send(Message.MovedAddDrag({ drag })),
              endedAddDrag: () => send(Message.EndedAddDrag()),
              releasedAddDrag: (axis, net, flushed) => send(Message.ReleasedAddDrag({ axis, net, flushed })),
              clickedAddBoth: (flushed) => send(Message.ClickedAddBoth({ flushed })),
              pickedMenuItem: (index, flushed) => send(Message.PickedMenuItem({ index, flushed })),
              dismissedMenu: () => send(Message.DismissedMenu()),
              endedBirthFlash: (token) => send(Message.EndedBirthFlash({ token })),
              focusEditor: () => {
                if (!editor.isDestroyed) editor.view.focus();
              },
            })
          ),
          (furniture) => Effect.sync(() => furniture.stop()),
        );
        let drawn = initial.blockProps;
        const registered = views.get(initial.view);
        if (registered) {
          registered.takePending = (blockProps) => {
            // Attrs that are not drawn yet can hold other rows: the cells' positions are not theirs.
            const parsed = drawn !== null && blockProps === drawn ? parseTableProps(drawn) : null;
            const edits = parsed ? takePendingCellEdits(surface.querySelector("table")) : [];
            if (!parsed || edits.length === 0) return null;
            const { columns, rows } = edits.reduce(applyFlushed, parsed.data);
            return { ...drawn, columns, rows };
          };
          yield* Effect.addFinalizer(() => Effect.sync(() => void (registered.takePending = undefined)));
        }
        // `changes` starts with the args the furniture started with.
        yield* changes.pipe(
          Stream.drop(1),
          Stream.runForEach((args) =>
            Effect.sync(() => {
              drawn = args.blockProps;
              furniture.update(args);
            })
          ),
          Effect.forkScoped,
        );
      })
    ),
);

/**
 * Places the handle menu against its pill's LIVE viewport box (the open menu
 * keeps the pill drawn) — measuring the element is the one way to stay
 * consistent with the CSS-resolved handle offset without reading the var
 * back into JS — and keeps it there while it lives.
 */
const PlaceHandleMenu = Mount.makeStream(
  "PlaceHandleMenu",
  { args: { kind: Axis } },
  (panel: HTMLElement, { kind }) =>
    Stream.callback<never>(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const selector = kind === "column" ? "[data-table-column-handle]" : "[data-table-row-handle]";
          const handle = () => panel.parentElement?.querySelector(selector);
          let last = { x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 };
          const reference = {
            getBoundingClientRect: () => {
              const rect = handle()?.getBoundingClientRect();
              if (rect) {
                last = {
                  x: rect.left,
                  y: rect.top,
                  left: rect.left,
                  top: rect.top,
                  right: rect.right,
                  bottom: rect.bottom,
                  width: rect.width,
                  height: rect.height,
                };
              }
              return last;
            },
          };
          return followFloating(reference, panel, {
            placement: kind === "column" ? "bottom-start" : "right-start",
            middleware: menuMiddleware(6),
          });
        }),
        (placed) => Effect.sync(() => placed.stop()),
      )
    ),
);

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

/**
 * Post-commit side effects of one structural mutation, computed from the
 * COMMITTED result: an optional cell to move the caret into (single adds —
 * the focus replaces the usual editor-view refocus) and optional cell ranges
 * to wash with the one-shot birth flash (every add).
 */
type StructuralEffects = { focus?: CellPosition | undefined; flash?: ReadonlyArray<FlashRange> | undefined };

const applyFlushed = (data: TableData, flushed: FlushedCellEdit): TableData =>
  flushed.row === HEADER_ROW
    ? updateHeader(data, flushed.col, flushed.value)
    : updateCell(data, flushed.row, flushed.col, flushed.value);

/** The node view's freshest table data: the local commit while it holds, else the attrs'. */
const currentData = (model: StructuredTableNodeViewModel, attrs: DocAtomAttrs): TableData =>
  model.local !== null && model.local.basis === attrs.blockProps
    ? model.local.data
    : parsedOf(attrs)?.data ?? EMPTY_TABLE;

const StructuredTableNodeViewDef = Html.component({
  name: "StructuredTableNodeView",
  props: AtomNodeViewProps,
  model: StructuredTableNodeViewModel,
  message: StructuredTableNodeViewMessage,
  events: AtomNodeViewEvents,
});

/**
 * Editor node view for `docStructuredTable`: the same Option D table the read
 * surface renders, with every cell editable in place. The wrapper stays
 * `contenteditable="false"` (PM strips unknown editable children otherwise —
 * see CodeBlockNodeView) while each cell is its own rich-text editable
 * island; the node view's default `stopEvent` keeps events from those
 * islands away from ProseMirror. Its root carries
 * `data-docs-block-type="structured-table"` on the section, as the read
 * surface does.
 *
 * Every mutation funnels through one commit, which shallow-merges the new
 * columns/rows into `blockProps` (title/density ride along untouched) — one
 * `RequestedAttrs` write, which convert.ts turns into a single updateBlock
 * op. The `relative` surface div around TableGrid holds the Notion-style
 * overlay furniture (none of it renders when the editor is read-only); the
 * TrackTableFurniture Mount on it runs the pointer side:
 *
 * - Add bars/corner (AddButtons) append columns/rows at the table edges. The
 *   right/bottom bars also drive an add drag: dragging outward stacks ghost
 *   column/row slabs (AddDragPreview) and dragging back over trailing EMPTY
 *   columns/rows marks them for removal; release folds the whole net change
 *   into ONE commit (applyAddDrag).
 * - While a cell holds focus, its th/td carries the editor-only accent ring
 *   (EDITOR_CELL_FOCUS_CLASS) and two gray notches (FocusNotches) mark the
 *   focused column/row edges, tracked via TableGrid's FocusedCell.
 * - Every add answers "where did it land?" twice: a one-shot accent wash over
 *   the new column/row (BirthFlash, one per add) and — for single adds
 *   (bar click, corner, menu inserts; never drag-many/duplicate) — the caret
 *   moves straight into the new column's header / new row's first cell.
 * - Pill handles (Handles) appear for the hovered column/body row, positioned
 *   from cell rects measured against the surface (overlay-geometry). Hover
 *   lingers briefly after the pointer leaves the grid so the off-edge pills
 *   stay reachable.
 * - Clicking a handle selects the whole column/row (SelectionOverlay draws
 *   one accent union rect) and opens its floating menu (HandleMenu); each
 *   action is one pure mutation, closing the menu and clearing the
 *   selection.
 * - Dragging a handle past the 10px dead zone reorders: boundary offsets from
 *   overlay-geometry drive the DropIndicator line and the translucent
 *   DragRegionOverlay, and mouseup commits moveColumn/moveRow.
 */
export const StructuredTableNodeView = StructuredTableNodeViewDef.make({
  init: () => ({
    local: null,
    historyRevision: 0,
    hover: EMPTY_HOVER,
    lingerHover: EMPTY_HOVER,
    lingerToken: 0,
    handleHovered: false,
    selection: null,
    menu: null,
    focusedCell: null,
    flash: null,
    flashToken: 0,
    pendingFocus: null,
    focusToken: 0,
    drag: null,
    addDrag: null,
    tooltip: null,
    tooltipToken: 0,
    geometry: NO_GEOMETRY,
  }),
  update: ($, message) => {
    const model = $.model;
    const attrs = $.props.attrs;
    const commitOf = (next: TableData) =>
      AtomNodeViewEvents.RequestedAttrs({
        attrs: { ...attrs, blockProps: { ...blockPropsOf(attrs), columns: next.columns, rows: next.rows } },
      });
    const focusEditor = AtomNodeViewEvents.RequestedEditorAction({ action: "focus" });
    const localOf = (data: TableData) => ({ basis: attrs.blockProps, data });
    // The commit and its undo can both land before the next render. The attrs are then the local
    // commit's basis again, and only this ends the local data.
    const history = (action: "undo" | "redo") =>
      $.evolve({ local: null, historyRevision: (revision) => revision + 1 }).emit(
        AtomNodeViewEvents.RequestedEditorAction({ action }),
      );
    const commit = (next: TableData) => $.evolve({ local: localOf(next) }).emit(commitOf(next));

    // Every structural mutation funnels through here: apply the cell edit the
    // furniture flushed, run the pure transform against the freshest data,
    // commit, and route focus. `effects` — computed from the committed
    // result, so index math never races a flushed cell edit — may name a
    // freshly added cell to move the caret into (that focus REPLACES the
    // editor-view refocus; the whole-cell ring and gray notches light up with
    // it) and/or ranges to wash with the one-shot birth flash.
    const structural = (
      transform: (current: TableData) => TableData,
      options: {
        readonly flushed: FlushedCellEdit | null;
        readonly effects?: ((next: TableData) => StructuralEffects | null) | undefined;
        readonly fields?: UiStruct.EvolveFields<StructuredTableNodeViewModel> | undefined;
        readonly before?: ReadonlyArray<typeof AtomNodeViewEvents.Type> | undefined;
      },
    ) => {
      const events = [...(options.before ?? [])];
      let previous = currentData(model, attrs);
      if (options.flushed) {
        previous = applyFlushed(previous, options.flushed);
        events.push(commitOf(previous));
      }
      const next = transform(previous);
      events.push(commitOf(next));
      const resolved = next === previous ? null : options.effects?.(next) ?? null;
      const focusToken = model.focusToken + 1;
      const flash = resolved?.flash && resolved.flash.length > 0
        ? { token: model.flashToken + 1, ranges: resolved.flash }
        : null;
      if (!resolved?.focus) events.push(focusEditor);
      const step = $.evolve({
        ...options.fields,
        local: localOf(next),
        pendingFocus: resolved?.focus ? { token: focusToken, ...resolved.focus } : null,
        focusToken,
        ...(flash ? { flash, flashToken: flash.token } : {}),
      }).emit(...events);
      return flash ? step.run(WaitBeforeFlashEnds.make({ token: flash.token })) : step;
    };

    const lingerToken = model.lingerToken + 1;
    const scheduleLingerClear = (fields: UiStruct.EvolveFields<StructuredTableNodeViewModel>) =>
      $.evolve({ ...fields, lingerToken }).run(WaitBeforeHandlesFade.make({ token: lingerToken }));
    const cancelTooltip = (bar: AddBar) =>
      model.tooltip?.bar === bar ? $.evolve({ tooltip: null, tooltipToken: (token) => token + 1 }) : $.model;

    return Message.match(message, {
      CommittedGridHeader: ({ col, value }) => commit(updateHeader(currentData(model, attrs), col, value)),
      CommittedGridCell: ({ row, col, value }) => commit(updateCell(currentData(model, attrs), row, col, value)),
      HoveredGridCell: ({ row, col }) => {
        const hover = { hoverRow: row, hoverCol: col };
        return $.evolve({ hover, lingerHover: hover, lingerToken });
      },
      // Leaving the grid clears hover after a grace period (unless the pointer
      // is on a handle) — without it the off-edge pills would go the instant
      // the pointer crosses from the table onto them.
      LeftGrid: () => scheduleLingerClear({ hover: EMPTY_HOVER }),
      EnteredHandle: () => $.evolve({ handleHovered: true, lingerToken }),
      LeftHandle: () => scheduleLingerClear({ handleHovered: false }),
      CompletedWaitBeforeHandlesFade: ({ token }) =>
        token === model.lingerToken && !model.handleHovered ? $.evolve({ lingerHover: EMPTY_HOVER }) : $.model,
      FocusedGridCell: ({ row, col }) => $.evolve({ focusedCell: { row, col } }),
      BlurredGridCell: () => $.evolve({ focusedCell: null }),
      RequestedUndoGrid: () => history("undo"),
      RequestedRedoGrid: () => history("redo"),
      EnteredAddBar: ({ bar }) => {
        const token = model.tooltipToken + 1;
        return $.evolve({
          tooltip: { bar, open: model.tooltip?.bar === bar && model.tooltip.open },
          tooltipToken: token,
        }).run(WaitBeforeTooltip.make({ token }));
      },
      LeftAddBar: ({ bar }) => cancelTooltip(bar),
      PressedAddBar: ({ bar }) => cancelTooltip(bar),
      CompletedWaitBeforeTooltip: ({ token }) =>
        token === model.tooltipToken && model.tooltip !== null
          ? $.evolve({ tooltip: { bar: model.tooltip.bar, open: true } })
          : $.model,
      CompletedWaitBeforeFlashEnds: ({ token }) => model.flash?.token === token ? $.evolve({ flash: null }) : $.model,
      EndedBirthFlash: ({ token }) => model.flash?.token === token ? $.evolve({ flash: null }) : $.model,
      // Once the attrs move on from the ones a local commit was made against,
      // the local data is done: an undo back to those attrs must not revive it.
      ChangedBlockProps: () =>
        model.local !== null && model.local.basis !== attrs.blockProps ? $.evolve({ local: null }) : $.model,
      MeasuredFurniture: ({ geometry }) => $.evolve({ geometry }),
      ClickedHandle: ({ axis, index }) => {
        const data = currentData(model, attrs);
        return $.evolve({
          selection: axis === "column"
            ? { anchor: { row: HEADER_ROW, col: index }, head: { row: data.rows.length - 1, col: index } }
            : { anchor: { row: index, col: 0 }, head: { row: index, col: data.columns.length - 1 } },
          menu: { kind: axis, index },
        });
      },
      MovedReorderDrag: ({ drag }) => $.evolve({ drag }),
      EndedReorderDrag: () => $.evolve({ drag: null }),
      // The drop closes the menu, which hands focus back to the editor view,
      // then moves the column/row.
      DroppedReorderDrag: ({ axis, from, to, flushed }) =>
        structural((current) => (axis === "column" ? moveColumn(current, from, to) : moveRow(current, from, to)), {
          flushed,
          before: [focusEditor],
          fields: { drag: null, menu: null, selection: null },
        }),
      // A plain bar click appends one column/row: the caret lands in the new
      // column's header / new row's first cell, and the birth flash marks it.
      ClickedAddBar: ({ axis, flushed }) =>
        axis === "column"
          ? structural((current) => addColumn(current), {
            flushed,
            fields: { addDrag: null },
            effects: (next) => ({
              focus: { row: HEADER_ROW, col: next.columns.length - 1 },
              flash: [columnsFlashRange(next, next.columns.length - 1, next.columns.length - 1)],
            }),
          })
          : structural((current) => addRow(current), {
            flushed,
            fields: { addDrag: null },
            effects: (next) => ({
              focus: { row: next.rows.length - 1, col: 0 },
              flash: [rowsFlashRange(next, next.rows.length - 1, next.rows.length - 1)],
            }),
          }),
      MovedAddDrag: ({ drag }) => $.evolve({ addDrag: drag }),
      EndedAddDrag: () => $.evolve({ addDrag: null }),
      // Drag-to-add-many: no focus move (nothing singular to focus), one flash
      // over the whole added region; removals flash nothing.
      ReleasedAddDrag: ({ axis, net, flushed }) =>
        structural((current) => applyAddDrag(current, axis, net), {
          flushed,
          fields: { addDrag: null },
          effects: (next) =>
            net > 0
              ? {
                flash: [
                  axis === "column"
                    ? columnsFlashRange(next, next.columns.length - net, next.columns.length - 1)
                    : rowsFlashRange(next, next.rows.length - net, next.rows.length - 1),
                ],
              }
              : null,
        }),
      ClickedAddBoth: ({ flushed }) =>
        structural((current) => addRow(addColumn(current)), {
          flushed,
          effects: (next) => {
            const col = next.columns.length - 1;
            const row = next.rows.length - 1;
            return {
              focus: { row: HEADER_ROW, col },
              flash: [
                columnsFlashRange(next, col, col),
                // The row slab stops before the corner cell the column slab
                // already covers, so the two washes read as one clean L.
                { anchor: { row, col: 0 }, head: { row, col: col - 1 } },
              ],
            };
          },
        }),
      // Items that create a column/row carry `adds`: flash the newcomer, and
      // (inserts only) move the caret into its header/first cell. The menu
      // closes WITHOUT the dismissal's focus handoff — the commit just routed
      // focus (into the new cell for inserts, back to the editor view
      // otherwise).
      PickedMenuItem: ({ index, flushed }) => {
        const menu = model.menu;
        if (menu === null) return $.model;
        const data = currentData(model, attrs);
        const item = handleMenuItems(menu.kind, menu.index, data.columns.length, data.rows.length)[index];
        if (!item || item.disabled) return $.model;
        return structural(item.apply, {
          flushed,
          fields: { menu: null, selection: null },
          effects: (next) => {
            if (!item.adds) return null;
            const at = item.adds.index;
            return menu.kind === "column"
              ? { focus: item.adds.focus ? { row: HEADER_ROW, col: at } : undefined, flash: [columnsFlashRange(next, at, at)] }
              : { focus: item.adds.focus ? { row: at, col: 0 } : undefined, flash: [rowsFlashRange(next, at, at)] };
          },
        });
      },
      // Escape or a click-away: the furniture already handed focus back to
      // ProseMirror, so a plain Mod-Z right after keeps reaching the history.
      DismissedMenu: () => model.menu === null ? $.model : $.evolve({ menu: null, selection: null }),
    });
  },
  view: (h, model) => {
    const { attrs, node, editable } = h.props;
    const parsed = parsedOf(attrs);
    const wrapper = NodeViewWrapper(h)
      .attrs({
        id: blockPlaceId(attrs.blockId),
        "data-doc-node": node,
        "data-doc-lane": docBlockLaneName(WIDE_LEFT_BLOCK_LAYOUT),
        "data-doc-block-type": "structured-table",
        contenteditable: "false",
      })
      .class(docBlockLayoutClasses(WIDE_LEFT_BLOCK_LAYOUT));
    if (!parsed) {
      return wrapper.children(
        h.div
          .class(
            "rounded-[var(--radius)] border border-dashed bg-muted/30 p-3 text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground",
          )
          .children(`Invalid ${STRUCTURED_TABLE_LABEL} block — see agent description for the expected shape.`),
      );
    }

    const data = currentData(model, attrs);
    const showFurniture = editable;
    const { hover, drag, addDrag, menu, selection } = model;
    const lastCol = data.columns.length - 1;
    const lastRow = data.rows.length - 1;
    const geometry = model.geometry;

    // Which column/body-row shows its handle: an active drag pins it, an open
    // menu holds it, otherwise the (lingering) hover drives it.
    const rawHandleCol = drag?.axis === "column"
      ? drag.index
      : menu?.kind === "column"
      ? menu.index
      : model.lingerHover.hoverCol;
    const handleCol = rawHandleCol !== null && rawHandleCol <= lastCol ? rawHandleCol : null;
    const rawHandleRow = drag?.axis === "row" ? drag.index : menu?.kind === "row" ? menu.index : model.lingerHover.hoverRow;
    const handleRow = rawHandleRow !== null && rawHandleRow !== HEADER_ROW && rawHandleRow <= lastRow
      ? rawHandleRow
      : null;

    // Handle pill positions from cell rects, surface-relative, as the
    // furniture measured them for this column/row. The off-edge axis is a
    // calc() string over the themed handle offset, so the pill's distance
    // from the table edge resolves in CSS.
    const columnHandleLeft = showFurniture && handleCol !== null && geometry.columnHandle?.col === handleCol
      ? geometry.columnHandle.left
      : null;
    const rowHandleTop = showFurniture && handleRow !== null && geometry.rowHandle?.row === handleRow
      ? geometry.rowHandle.top
      : null;
    const focus = showFurniture && model.focusedCell && geometry.focus &&
        geometry.focus.row === model.focusedCell.row && geometry.focus.col === model.focusedCell.col &&
        model.focusedCell.col <= lastCol && model.focusedCell.row <= lastRow
      ? geometry.focus
      : null;
    const selectionRect = showFurniture && selection ? geometry.selection : null;
    const dragRegionRect = showFurniture && drag ? geometry.dragRegion : null;

    // Live add-drag preview: the doomed trailing-empty region when removing,
    // and the count label pinned near the pointer.
    let addDragPreview: { table: Rect; removalRect: Rect | null; labelPosition: { left: number; top: number } } | null =
      null;
    if (showFurniture && addDrag && addDrag.net !== 0 && geometry.addTable) {
      const { table, columnBounds, rowBounds } = geometry.addTable;
      let removalRect: Rect | null = null;
      if (addDrag.net < 0) {
        if (addDrag.axis === "column") {
          const start = columnBounds[data.columns.length + addDrag.net]!;
          removalRect = {
            left: start,
            top: table.top,
            width: columnBounds[columnBounds.length - 1]! - start,
            height: table.height,
          };
        } else if (rowBounds) {
          const start = rowBounds[data.rows.length + addDrag.net]!;
          removalRect = {
            left: table.left,
            top: start,
            width: table.width,
            height: rowBounds[rowBounds.length - 1]! - start,
          };
        }
      }
      // Label trails the pointer; on column drags the left edge is clamped
      // back over the table so it never disappears under whatever system UI
      // is docked right of the editor canvas.
      addDragPreview = {
        table,
        removalRect,
        labelPosition: {
          left: Math.min(
            addDrag.pointerX - addDrag.surfaceLeft + 16,
            addDrag.axis === "column" ? table.left + table.width - 96 : Number.POSITIVE_INFINITY,
          ),
          top: addDrag.pointerY - addDrag.surfaceTop + 16,
        },
      };
    }

    // Floating reorder preview: a simplified clone of the dragged column/row
    // following the pointer, sized from the measured drag-region rect. It is
    // text-only — marks don't need to survive a half-second drag ghost, but
    // a span cell must still show its words.
    const reorderPreview = showFurniture && drag && dragRegionRect
      ? DragPreview(h, {
        axis: drag.axis,
        cells: drag.axis === "column"
          ? [
            tableCellToPlainText(data.columns[drag.index] ?? ""),
            ...data.rows.map((row) => tableCellToPlainText(row[drag.index] ?? "")),
          ]
          : (data.rows[drag.index] ?? []).map(tableCellToPlainText),
        position: { left: drag.pointerX - drag.surfaceLeft + 12, top: drag.pointerY - drag.surfaceTop + 12 },
        size: { width: dragRegionRect.width, height: dragRegionRect.height },
      }).key("drag-preview")
      : null;

    // The menu anchors to its pill, so it shows while the pill does.
    const menuPillShown = menu?.kind === "column" ? columnHandleLeft !== null : rowHandleTop !== null;
    const handleMenu = showFurniture && menu && !drag && menuPillShown
      ? HandleMenu(h, handleMenuItems(menu.kind, menu.index, data.columns.length, data.rows.length), menu.kind)
        .key(`menu-${menu.kind}`)
        .onMount(PlaceHandleMenu({ kind: menu.kind }))
      : null;

    const flashRects = model.flash && geometry.flash?.token === model.flash.token ? geometry.flash.rects : [];

    return wrapper.children(
      h.section
        .class(TABLE_SECTION_CLASSES)
        .attrs({ "data-docs-block-type": "structured-table", "data-source-id": attrs.blockId ?? "" })
        .children(
          // The surface hugs the shrink-to-content frame (capped at the lane),
          // so the add bars sit on the table's own right/bottom edges.
          h.div
            .class("relative w-fit max-w-full")
            .attrs({
              "data-structured-table-surface": "",
              "data-hover-row": hover.hoverRow === null ? undefined : String(hover.hoverRow),
              "data-hover-col": hover.hoverCol === null ? undefined : String(hover.hoverCol),
              "data-header-row-hovered": hover.hoverRow === HEADER_ROW ? "" : undefined,
              "data-table-selection": selection ? "active" : "none",
            })
            .onMount(
              TrackTableFurniture({
                view: h.props.view,
                furniture: showFurniture,
                blockProps: attrs.blockProps,
                data,
                handleCol,
                handleRow,
                selection,
                focusedCell: model.focusedCell,
                drag: drag && { axis: drag.axis, index: drag.index },
                addDrag: addDrag?.axis ?? null,
                menu,
                flash: model.flash,
                pendingFocus: model.pendingFocus,
              }),
            )
            .children(
              TableGrid(h, {
                key: "grid",
                props: { data, editable, historyRevision: model.historyRevision, ...(parsed.title === undefined ? {} : { ariaLabel: parsed.title }) },
                onEmit: {
                  CommittedHeader: ({ col, value }) => Message.CommittedGridHeader({ col, value }),
                  CommittedCell: ({ row, col, value }) => Message.CommittedGridCell({ row, col, value }),
                  HoveredCell: ({ row, col }) => Message.HoveredGridCell({ row, col }),
                  LeftGrid: () => Message.LeftGrid(),
                  FocusedCell: ({ row, col }) => Message.FocusedGridCell({ row, col }),
                  BlurredCell: () => Message.BlurredGridCell(),
                  RequestedUndo: () => Message.RequestedUndoGrid(),
                  RequestedRedo: () => Message.RequestedRedoGrid(),
                },
              }),
              showFurniture && [
                ...AddButtons(h, {
                  lastColumnHovered: hover.hoverCol === lastCol,
                  lastRowHovered: hover.hoverRow !== null && hover.hoverRow === lastRow && lastRow >= 0,
                  tooltip: model.tooltip?.open ? model.tooltip.bar : null,
                  onEnter: (bar) => Message.EnteredAddBar({ bar }),
                  onLeave: (bar) => Message.LeftAddBar({ bar }),
                }),
                ...FocusNotches(h, { columnTick: focus?.columnTick ?? null, rowTick: focus?.rowTick ?? null }),
                columnHandleLeft !== null &&
                ColumnHandle(h, {
                  left: columnHandleLeft,
                  top: HANDLE_OFFSET_CALC,
                  active: drag?.axis === "column" || menu?.kind === "column",
                  onEnter: Message.EnteredHandle(),
                  onLeave: Message.LeftHandle(),
                }).key("column-handle"),
                rowHandleTop !== null &&
                RowHandle(h, {
                  left: ROW_HANDLE_OFFSET_CALC,
                  top: rowHandleTop,
                  active: drag?.axis === "row" || menu?.kind === "row",
                  onEnter: Message.EnteredHandle(),
                  onLeave: Message.LeftHandle(),
                }).key("row-handle"),
                SelectionOverlay(h, selectionRect)?.key("selection") ?? null,
                ...(model.flash ? BirthFlash(h, model.flash.token, flashRects) || [] : []),
                drag && DropIndicator(h, drag.axis, gapPosition(drag.offsets, drag.slotIndex)).key("drop-indicator"),
                DragRegionOverlay(h, dragRegionRect)?.key("drag-region") ?? null,
                reorderPreview,
                addDrag && addDragPreview &&
                AddDragPreview(h, { axis: addDrag.axis, net: addDrag.net, ...addDragPreview })?.key("add-drag-preview"),
                handleMenu,
              ],
            ),
        ),
    );
  },
});

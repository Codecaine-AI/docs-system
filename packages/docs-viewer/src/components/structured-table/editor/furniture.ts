import { Schema } from "effect";
import { trackAddDragPress, trailingEmptyColumns, trailingEmptyRows, type AddDragAxis } from "./add-drag";
import { FlashRange } from "./BirthFlash";
import { flushCellEdit, focusCellElement, type FlushedCellEdit } from "./EditableCell";
import { CellPosition, HEADER_ROW, Rect, unionRect } from "./geometry";
import type { AddBar } from "./AddButtons";
import { NotchPoint } from "./FocusNotches";
import type { TableData } from "./mutations";
import { cellRect, columnOffsets, rangeRects, rowOffsets, tableCells } from "./overlay-geometry";
import { trackReorderPress, type ReorderAxis } from "./reorder-drag";

// The DOM side of the structured-table node view's overlay furniture: the
// pointer sessions of the handles and add bars, the menu's dismissal, and
// the measuring of every overlay against the surface div. The node view's
// TrackTableFurniture Mount runs `trackFurniture` on its surface and turns
// each report into a message; the node view's Model holds the state and its
// view draws the furniture from it.

/** Column pill: 28×16, centered on the column, raised above the table's top edge. */
const COLUMN_HANDLE_SIZE = { width: 28, height: 16 };
/** Row pill: 16×28, centered on the body row, pushed left of the table's left edge. */
const ROW_HANDLE_SIZE = { width: 16, height: 28 };

export const Axis = Schema.Literals(["column", "row"]);

/** A cell-range selection (anchor/head in grid coordinates, header row = HEADER_ROW). */
export const TableSelection = Schema.Struct({ anchor: CellPosition, head: CellPosition });
export type TableSelection = typeof TableSelection.Type;

/** The open handle menu: which handle, at which index. */
export const HandleMenuState = Schema.Struct({ kind: Axis, index: Schema.Number });

/** The birth flash in flight: one token per add, and the cell ranges it washes. */
export const FlashState = Schema.Struct({ token: Schema.Number, ranges: Schema.Array(FlashRange) });

/** A freshly added cell the caret moves into, once it exists. */
export const PendingFocus = Schema.Struct({ token: Schema.Number, row: Schema.Number, col: Schema.Number });

/** A live reorder drag, with the surface's viewport origin at the last move (the floating preview's frame). */
export const ReorderDragState = Schema.Struct({
  axis: Axis,
  index: Schema.Number,
  targetIndex: Schema.Number,
  slotIndex: Schema.Number,
  offsets: Schema.Array(Schema.Number),
  pointerX: Schema.Number,
  pointerY: Schema.Number,
  surfaceLeft: Schema.Number,
  surfaceTop: Schema.Number,
});
export type ReorderDragState = typeof ReorderDragState.Type;

/** A live add-bar drag, with the surface's viewport origin at the last move (the count label's frame). */
export const AddDragState = Schema.Struct({
  axis: Axis,
  net: Schema.Number,
  pointerX: Schema.Number,
  pointerY: Schema.Number,
  surfaceLeft: Schema.Number,
  surfaceTop: Schema.Number,
});
export type AddDragState = typeof AddDragState.Type;

/**
 * What the furniture measured against the surface, all in surface
 * coordinates. Each piece names what it was measured for, so a view never
 * draws a measure of an older state at a new place.
 */
export const FurnitureGeometry = Schema.Struct({
  columnHandle: Schema.NullOr(Schema.Struct({ col: Schema.Number, left: Schema.Number })),
  rowHandle: Schema.NullOr(Schema.Struct({ row: Schema.Number, top: Schema.Number })),
  selection: Schema.NullOr(Rect),
  dragRegion: Schema.NullOr(Rect),
  focus: Schema.NullOr(
    Schema.Struct({
      row: Schema.Number,
      col: Schema.Number,
      columnTick: Schema.NullOr(NotchPoint),
      rowTick: Schema.NullOr(NotchPoint),
    }),
  ),
  /** The full table and its boundaries, while an add drag runs (ghost slabs and the removal region). */
  addTable: Schema.NullOr(
    Schema.Struct({
      table: Rect,
      columnBounds: Schema.Array(Schema.Number),
      rowBounds: Schema.NullOr(Schema.Array(Schema.Number)),
    }),
  ),
  /** The birth flash's slabs, measured once per token. */
  flash: Schema.NullOr(Schema.Struct({ token: Schema.Number, rects: Schema.Array(Rect) })),
});
export type FurnitureGeometry = typeof FurnitureGeometry.Type;

export const NO_GEOMETRY: FurnitureGeometry = {
  columnHandle: null,
  rowHandle: null,
  selection: null,
  dragRegion: null,
  focus: null,
  addTable: null,
  flash: null,
};

/** What the furniture follows: the node view's state that decides what to measure and listen for. */
export interface FurnitureState {
  /** Whether the furniture shows (an editable editor). */
  readonly furniture: boolean;
  /** The node's blockProps, by identity: a new one is reported. */
  readonly blockProps: unknown;
  readonly data: TableData;
  readonly handleCol: number | null;
  readonly handleRow: number | null;
  readonly selection: TableSelection | null;
  readonly focusedCell: CellPosition | null;
  readonly drag: { readonly axis: ReorderAxis; readonly index: number } | null;
  readonly addDrag: AddDragAxis | null;
  readonly menu: { readonly kind: ReorderAxis; readonly index: number } | null;
  readonly flash: { readonly token: number; readonly ranges: ReadonlyArray<FlashRange> } | null;
  readonly pendingFocus: { readonly token: number; readonly row: number; readonly col: number } | null;
}

/** What the furniture reports to the node view. */
export interface FurnitureEvents {
  /** The node's blockProps changed: a commit landed, or an undo, redo or remote change came in. */
  readonly changedBlockProps: () => void;
  readonly measured: (geometry: FurnitureGeometry) => void;
  /** A press on an add bar or the corner: its tooltip goes. */
  readonly pressedAddBar: (bar: AddBar) => void;
  readonly clickedHandle: (axis: ReorderAxis, index: number) => void;
  readonly movedReorderDrag: (drag: ReorderDragState) => void;
  readonly endedReorderDrag: () => void;
  readonly droppedReorderDrag: (axis: ReorderAxis, from: number, to: number, flushed: FlushedCellEdit | null) => void;
  readonly clickedAddBar: (axis: AddDragAxis, flushed: FlushedCellEdit | null) => void;
  readonly movedAddDrag: (drag: AddDragState) => void;
  readonly endedAddDrag: () => void;
  readonly releasedAddDrag: (axis: AddDragAxis, net: number, flushed: FlushedCellEdit | null) => void;
  readonly clickedAddBoth: (flushed: FlushedCellEdit | null) => void;
  readonly pickedMenuItem: (index: number, flushed: FlushedCellEdit | null) => void;
  /** A press outside the open menu, or Escape while it is open: the menu closes. */
  readonly dismissedMenu: () => void;
  readonly endedBirthFlash: (token: number) => void;
  /**
   * Hands focus back to ProseMirror as the menu closes, at once, inside the
   * dismissing press's capture phase: a click-away that lands on a
   * focusable target (a cell, say) still wins, as the browser's own focus
   * change comes after.
   */
  readonly focusEditor: () => void;
}

/**
 * When the frame scrolls, cells measured against the surface can sit outside
 * it; furniture drawn from those rects is held to the surface's visible
 * width so it never spills past the table into the page.
 */
function clampToSurface(left: number, width: number, surface: HTMLElement): number {
  // No layout box (unlaid-out or detached surface): nothing to clamp against.
  if (surface.clientWidth === 0) return left;
  return Math.min(Math.max(left, 0), Math.max(surface.clientWidth - width, 0));
}

function clipToSurface(rect: Rect | null, surface: HTMLElement): Rect | null {
  if (!rect || surface.clientWidth === 0) return rect;
  const left = Math.max(rect.left, 0);
  const right = Math.min(rect.left + rect.width, surface.clientWidth);
  return right > left ? { ...rect, left, width: right - left } : null;
}

const AXIS_CONTROLS = {
  "[data-table-column-handle]": "column",
  "[data-table-row-handle]": "row",
} as const;

/**
 * Runs the furniture of one structured-table surface: listeners on the
 * surface for the handles, add bars, corner, menu and birth flash; pointer
 * sessions on the document while a handle or bar is pressed; the menu's
 * dismissal listeners while it is open; and a measure of every overlay each
 * time `update` gives a new state or the frame scrolls.
 */
export function trackFurniture(
  surface: HTMLElement,
  initial: FurnitureState,
  events: FurnitureEvents,
): { readonly update: (state: FurnitureState) => void; readonly stop: () => void } {
  const doc = surface.ownerDocument;
  let state = initial;
  let stopSession: (() => void) | null = null;
  let lastGeometry = "";
  let flashRects: { token: number; rects: ReadonlyArray<Rect> } | null = null;
  let focusedToken: number | null = null;
  let menuOpen = false;

  const table = () => surface.querySelector<HTMLTableElement>("table");
  const flush = () => flushCellEdit(table());

  const measure = (): FurnitureGeometry => {
    if (!state.furniture) return NO_GEOMETRY;
    const cells = tableCells(table());
    const lastCol = state.data.columns.length - 1;
    const lastRow = state.data.rows.length - 1;
    const range = (anchor: CellPosition, head: CellPosition) =>
      clipToSurface(unionRect(rangeRects(cells, surface, anchor, head)), surface);

    let columnHandle: FurnitureGeometry["columnHandle"] = null;
    if (state.handleCol !== null) {
      const rect = cellRect(cells, surface, HEADER_ROW, state.handleCol);
      // A column scrolled partly out of the frame keeps its pill over the
      // visible part of the surface.
      if (rect) {
        columnHandle = {
          col: state.handleCol,
          left: clampToSurface(
            rect.left + rect.width / 2 - COLUMN_HANDLE_SIZE.width / 2,
            COLUMN_HANDLE_SIZE.width,
            surface,
          ),
        };
      }
    }
    let rowHandle: FurnitureGeometry["rowHandle"] = null;
    if (state.handleRow !== null) {
      const rect = cellRect(cells, surface, state.handleRow, 0);
      if (rect) rowHandle = { row: state.handleRow, top: rect.top + rect.height / 2 - ROW_HANDLE_SIZE.height / 2 };
    }

    const drag = state.drag;
    const dragRegion = drag === null
      ? null
      : drag.axis === "column"
      ? range({ row: HEADER_ROW, col: drag.index }, { row: lastRow, col: drag.index })
      : range({ row: drag.index, col: 0 }, { row: drag.index, col: lastCol });

    // Focused-cell position notches: a horizontal tick centered on the top
    // edge of the focused cell's column and a vertical tick centered on the
    // left edge of its row (the whole-cell accent ring is the th/td's own
    // :focus-within class). Guarded against stale coordinates after deletes.
    let focus: FurnitureGeometry["focus"] = null;
    const focused = state.focusedCell;
    if (focused && focused.col <= lastCol && focused.row <= lastRow) {
      const columnRect = cellRect(cells, surface, HEADER_ROW, focused.col);
      const rowRect = cellRect(cells, surface, focused.row, 0);
      focus = {
        row: focused.row,
        col: focused.col,
        columnTick: columnRect ? { left: columnRect.left + columnRect.width / 2, top: columnRect.top } : null,
        rowTick: rowRect ? { left: rowRect.left, top: rowRect.top + rowRect.height / 2 } : null,
      };
    }

    // The full-table rect (ghost slabs stack after its right/bottom edge)
    // and its boundaries, for the live add-drag preview.
    let addTable: FurnitureGeometry["addTable"] = null;
    if (state.addDrag !== null) {
      const columnBounds = columnOffsets(cells, surface, state.data.columns.length);
      const rowBounds = state.data.rows.length > 0 ? rowOffsets(cells, surface, state.data.rows.length) : null;
      const headerRect = cellRect(cells, surface, HEADER_ROW, 0);
      if (columnBounds && headerRect) {
        const tableTop = headerRect.top;
        const tableBottom = rowBounds ? rowBounds[rowBounds.length - 1]! : headerRect.top + headerRect.height;
        addTable = {
          table: {
            left: columnBounds[0]!,
            top: tableTop,
            width: columnBounds[columnBounds.length - 1]! - columnBounds[0]!,
            height: tableBottom - tableTop,
          },
          columnBounds,
          rowBounds,
        };
      }
    }

    // The birth flash measures ONCE per token, in the render that drew the
    // freshly added cells.
    const flash = state.flash;
    if (flash === null) flashRects = null;
    else if (flashRects?.token !== flash.token) {
      const rects: Array<Rect> = [];
      for (const ranged of flash.ranges) {
        const rect = unionRect(rangeRects(cells, surface, ranged.anchor, ranged.head));
        if (rect) rects.push(rect);
      }
      flashRects = { token: flash.token, rects };
    }

    return {
      columnHandle,
      rowHandle,
      selection: state.selection ? range(state.selection.anchor, state.selection.head) : null,
      dragRegion,
      focus,
      addTable,
      flash: flashRects,
    };
  };

  const remeasure = () => {
    const geometry = measure();
    const key = JSON.stringify(geometry);
    if (key === lastGeometry) return;
    lastGeometry = key;
    events.measured(geometry);
  };

  // Moves the caret into a freshly added cell once it exists.
  const focusPending = () => {
    const pending = state.pendingFocus;
    if (!pending || pending.token === focusedToken) return;
    const box = tableCells(table()).get(`${pending.row}:${pending.col}`);
    const element = box?.querySelector<HTMLElement>('[role="textbox"]');
    if (!element) return;
    focusedToken = pending.token;
    focusCellElement(element);
  };

  const origin = () => {
    const rect = surface.getBoundingClientRect();
    return { surfaceLeft: rect.left, surfaceTop: rect.top };
  };

  const endSession = () => {
    stopSession?.();
    stopSession = null;
  };

  const startReorder = (axis: ReorderAxis, index: number, press: MouseEvent) => {
    endSession();
    stopSession = trackReorderPress({
      doc,
      axis,
      index,
      startX: press.clientX,
      startY: press.clientY,
      measure: () => {
        const cells = tableCells(table());
        return axis === "column"
          ? columnOffsets(cells, surface, state.data.columns.length)
          : rowOffsets(cells, surface, state.data.rows.length);
      },
      onMove: (drag) => events.movedReorderDrag({ ...drag, ...origin() }),
      onEnd: (outcome) => {
        stopSession = null;
        if (outcome.kind === "click") events.clickedHandle(axis, index);
        else if (outcome.kind === "drop") events.droppedReorderDrag(axis, index, outcome.to, flush());
        else if (outcome.wasActive) events.endedReorderDrag();
      },
    });
  };

  const startAddDrag = (axis: AddDragAxis, press: MouseEvent) => {
    endSession();
    const data = state.data;
    stopSession = trackAddDragPress({
      doc,
      axis,
      startX: press.clientX,
      startY: press.clientY,
      limits: axis === "column"
        ? { trailingEmpty: trailingEmptyColumns(data), total: data.columns.length }
        : { trailingEmpty: trailingEmptyRows(data), total: data.rows.length },
      onMove: (drag) => events.movedAddDrag({ ...drag, ...origin() }),
      onEnd: (outcome) => {
        stopSession = null;
        if (outcome.kind === "click") events.clickedAddBar(axis, flush());
        else if (outcome.kind === "commit") events.releasedAddDrag(axis, outcome.net, flush());
        else if (outcome.wasActive) events.endedAddDrag();
      },
    });
  };

  const closest = (event: Event, selector: string): HTMLElement | null => {
    const hit = event.target instanceof Element ? event.target.closest<HTMLElement>(selector) : null;
    return hit && surface.contains(hit) ? hit : null;
  };

  // Every furniture mousedown stays out of ProseMirror (node selection, the
  // editor's drag handles) and out of native text selection;
  // preventDefault also keeps focus — and any in-flight cell edit — in place.
  const onMouseDown = (event: MouseEvent) => {
    if (!state.furniture) return;
    for (const [selector, axis] of Object.entries(AXIS_CONTROLS)) {
      if (!closest(event, selector)) continue;
      const index = axis === "column" ? state.handleCol : state.handleRow;
      if (event.button !== 0 || index === null) return;
      event.preventDefault();
      event.stopPropagation();
      startReorder(axis, index, event);
      return;
    }
    const bar = closest(event, "[data-table-add-column], [data-table-add-row]");
    if (bar) {
      const axis: AddDragAxis = bar.hasAttribute("data-table-add-column") ? "column" : "row";
      events.pressedAddBar(axis);
      if (event.button !== 0) return;
      event.preventDefault();
      event.stopPropagation();
      startAddDrag(axis, event);
      return;
    }
    if (closest(event, "[data-table-add-both]")) {
      events.pressedAddBar("both");
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (closest(event, "[data-table-handle-menu]")) {
      event.preventDefault();
      event.stopPropagation();
    }
  };

  const onClick = (event: MouseEvent) => {
    if (!state.furniture) return;
    if (closest(event, "[data-table-add-both]")) {
      events.clickedAddBoth(flush());
      return;
    }
    const button = closest(event, "[data-table-handle-menu] button");
    const panel = button?.closest("[data-table-handle-menu]");
    if (!button || !panel || (button as HTMLButtonElement).disabled) return;
    // `item.apply` runs against the node view's freshest data, so a
    // just-flushed cell edit survives the action.
    const index = Array.from(panel.querySelectorAll("button")).indexOf(button as HTMLButtonElement);
    if (index >= 0) events.pickedMenuItem(index, flush());
  };

  const onAnimationEnd = (event: Event) => {
    if (closest(event, "[data-table-birth-flash]") && state.flash) events.endedBirthFlash(state.flash.token);
  };

  // A scroll of the frame moves every cell under the surface: measure again.
  const onScroll = () => remeasure();

  // Capture phase, so handle/cell mousedowns that stopPropagation still
  // close the menu; mousedowns inside the panel are exempt.
  const onMenuMouseDown = (event: MouseEvent) => {
    const panel = surface.querySelector("[data-table-handle-menu]");
    if (panel && event.target instanceof globalThis.Node && panel.contains(event.target)) return;
    events.focusEditor();
    events.dismissedMenu();
  };
  const onMenuKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    events.focusEditor();
    events.dismissedMenu();
  };

  const listenToMenu = (open: boolean) => {
    if (open === menuOpen) return;
    menuOpen = open;
    if (open) {
      doc.addEventListener("mousedown", onMenuMouseDown, true);
      doc.addEventListener("keydown", onMenuKeyDown, true);
    } else {
      doc.removeEventListener("mousedown", onMenuMouseDown, true);
      doc.removeEventListener("keydown", onMenuKeyDown, true);
    }
  };

  surface.addEventListener("mousedown", onMouseDown);
  surface.addEventListener("click", onClick);
  surface.addEventListener("animationend", onAnimationEnd);
  surface.addEventListener("scroll", onScroll, true);

  const update = (next: FurnitureState) => {
    const changed = next.blockProps !== state.blockProps;
    state = next;
    if (changed) events.changedBlockProps();
    listenToMenu(next.furniture && next.menu !== null);
    remeasure();
    focusPending();
  };
  update(initial);

  return {
    update,
    stop: () => {
      endSession();
      listenToMenu(false);
      surface.removeEventListener("mousedown", onMouseDown);
      surface.removeEventListener("click", onClick);
      surface.removeEventListener("animationend", onAnimationEnd);
      surface.removeEventListener("scroll", onScroll, true);
    },
  };
}

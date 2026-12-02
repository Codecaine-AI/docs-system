import { tableCellToPlainText, type TableCell } from "@codecaine-ai/docs-model";
import { addColumn, addRow, removeColumn, removeRow, type TableData } from "./mutations";
import { DRAG_DEAD_ZONE_PX } from "./reorder-drag";

export type AddDragAxis = "column" | "row";

/** Pointer travel that mints one ghost column while dragging the right add bar (~AFFiNE's DefaultColumnWidth). */
export const ADD_DRAG_COLUMN_STEP_PX = 120;
/** Pointer travel that mints one ghost row while dragging the bottom add bar (~one body-row height). */
export const ADD_DRAG_ROW_STEP_PX = 36;

/** A live (past-dead-zone) add/remove drag on an add bar. */
export type ActiveAddDrag = {
  axis: AddDragAxis;
  /** Net change on release: +n appends n columns/rows, −n removes n trailing EMPTY ones. */
  net: number;
  /** Last pointer position in client coordinates (drives the floating count label). */
  pointerX: number;
  pointerY: number;
};

/** Content-free cell: the canonical "" plus (defensively) a span cell whose inserts are all empty. */
function isEmptyCell(cell: TableCell | undefined): boolean {
  return tableCellToPlainText(cell ?? "") === "";
}

/** Trailing columns whose header and every body cell are empty — the only ones a leftward add-bar drag may remove. */
export function trailingEmptyColumns(data: TableData): number {
  let count = 0;
  for (let col = data.columns.length - 1; col >= 0; col--) {
    const empty = isEmptyCell(data.columns[col]) && data.rows.every((row) => isEmptyCell(row[col]));
    if (!empty) break;
    count++;
  }
  return count;
}

/** Trailing rows whose every cell is empty — the only ones an upward add-bar drag may remove. */
export function trailingEmptyRows(data: TableData): number {
  let count = 0;
  for (let row = data.rows.length - 1; row >= 0; row--) {
    if (!data.rows[row]!.every((cell) => isEmptyCell(cell))) break;
    count++;
  }
  return count;
}

/**
 * Pure add-drag math: pointer travel along the bar's axis → net column/row
 * change. Positive travel adds one per `step` px; negative travel removes at
 * most the trailing-empty run, and never below one column/row.
 */
export function planAddDragNet(
  delta: number,
  step: number,
  trailingEmpty: number,
  total: number,
): number {
  if (delta >= 0) return Math.floor(delta / step);
  const wanted = Math.floor(-delta / step);
  const removable = Math.max(0, Math.min(wanted, trailingEmpty, total - 1));
  return removable === 0 ? 0 : -removable;
}

/**
 * Folds a net add-drag result into ONE TableData (the node view commits it via
 * a single `commitData` call): +n appends n empty columns/rows, −n removes up
 * to n empty rows/columns from the tail. Composed from the existing pure mutations.
 */
export function applyAddDrag(data: TableData, axis: AddDragAxis, net: number): TableData {
  let next = data;
  for (let i = 0; i < net; i++) {
    next = axis === "column" ? addColumn(next) : addRow(next);
  }
  if (net >= 0) return next;

  // The host flushes the focused cell before applying the drag. Recheck the
  // tail against that data since the drag preview used the earlier snapshot.
  const total = axis === "column" ? data.columns.length : data.rows.length;
  const trailingEmpty = axis === "column" ? trailingEmptyColumns(data) : trailingEmptyRows(data);
  const removable = Math.min(-net, trailingEmpty, total - 1);
  for (let i = 0; i < removable; i++) {
    next =
      axis === "column"
        ? removeColumn(next, next.columns.length - 1)
        : removeRow(next, next.rows.length - 1);
  }
  return next;
}

/** How an add-bar press ended: a click inside the dead zone, a net change to commit, or nothing. */
export type AddDragOutcome =
  | { readonly kind: "click" }
  | { readonly kind: "commit"; readonly net: number }
  | { readonly kind: "end"; readonly wasActive: boolean };

/**
 * Pointer-tracked add/remove drag for the add bars — the same
 * dead-zone/pointer-session shape as `trackReorderPress`, kept separate so
 * the two interactions never tangle. The node view's furniture Mount calls
 * this from a bar's mousedown; within the dead zone mouseup reports a click
 * (add exactly one, as a plain click always did); past it the drag
 * activates: the limits given at the press bound every move, each move
 * re-plans the net via `planAddDragNet`, the body cursor becomes
 * col/row-resize, Escape cancels, and mouseup reports the net (nothing at
 * net 0). Every listener comes off on drop, cancel, and when the returned
 * stop runs.
 */
export function trackAddDragPress(press: {
  readonly doc: Document;
  readonly axis: AddDragAxis;
  readonly startX: number;
  readonly startY: number;
  readonly limits: { readonly trailingEmpty: number; readonly total: number };
  readonly onMove: (drag: ActiveAddDrag) => void;
  readonly onEnd: (outcome: AddDragOutcome) => void;
}): () => void {
  const { doc, axis, startX, startY, limits } = press;
  const body = doc.body;
  const step = axis === "column" ? ADD_DRAG_COLUMN_STEP_PX : ADD_DRAG_ROW_STEP_PX;
  let active = false;
  let net = 0;
  let live = true;

  const teardown = () => {
    if (!live) return false;
    live = false;
    doc.removeEventListener("mousemove", onMouseMove);
    doc.removeEventListener("mouseup", onMouseUp);
    doc.removeEventListener("keydown", onKeyDown, true);
    if (active) body.style.cursor = "";
    return true;
  };

  const onMouseMove = (move: MouseEvent) => {
    const delta = axis === "column" ? move.clientX - startX : move.clientY - startY;
    if (!active) {
      if (Math.abs(delta) <= DRAG_DEAD_ZONE_PX) return;
      active = true;
      body.style.cursor = axis === "column" ? "col-resize" : "row-resize";
    }
    net = planAddDragNet(delta, step, limits.trailingEmpty, limits.total);
    press.onMove({ axis, net, pointerX: move.clientX, pointerY: move.clientY });
  };

  const onMouseUp = () => {
    const wasActive = active;
    if (!teardown()) return;
    if (!wasActive) press.onEnd({ kind: "click" });
    else if (net !== 0) press.onEnd({ kind: "commit", net });
    else press.onEnd({ kind: "end", wasActive: true });
  };

  const onKeyDown = (key: KeyboardEvent) => {
    if (key.key !== "Escape") return;
    key.stopPropagation();
    const wasActive = active;
    if (teardown()) press.onEnd({ kind: "end", wasActive });
  };

  doc.addEventListener("mousemove", onMouseMove);
  doc.addEventListener("mouseup", onMouseUp);
  doc.addEventListener("keydown", onKeyDown, true);
  return () => void teardown();
}

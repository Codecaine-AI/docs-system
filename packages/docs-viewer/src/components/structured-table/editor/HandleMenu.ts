import type { Html } from "@effect/ui/html";
import { cn } from "../../../ui/cn";
import { TABLE_CONTROL_FOCUS_CLASS } from "./Handles";
import type { TableData } from "./mutations";
import {
  addColumn,
  addRow,
  clearColumn,
  clearRow,
  duplicateColumn,
  duplicateRow,
  moveColumn,
  moveRow,
  removeColumn,
  removeRow,
} from "./mutations";

export type HandleMenuKind = "column" | "row";

export type HandleMenuItem = {
  label: string;
  disabled?: boolean;
  /** Pure TableData transform — the node view commits exactly one `apply(data)` per action. */
  apply: (data: TableData) => TableData;
  /**
   * For items that create a column/row (inserts, duplicate): the newcomer's
   * index after `apply`. Drives the node view's birth flash, and — for
   * inserts (`focus: true`) — moves the caret into the new column's header /
   * new row's first cell. Duplicates leave focus with the editor view.
   */
  adds?: { index: number; focus: boolean };
};

/** Column handle menu items with disabled states (exported for direct testing). */
export function buildColumnMenuItems(index: number, columnCount: number): HandleMenuItem[] {
  return [
    {
      label: "Insert left",
      apply: (data) => addColumn(data, index),
      adds: { index, focus: true },
    },
    {
      label: "Insert right",
      apply: (data) => addColumn(data, index + 1),
      adds: { index: index + 1, focus: true },
    },
    {
      label: "Move left",
      disabled: index === 0,
      apply: (data) => moveColumn(data, index, index - 1),
    },
    {
      label: "Move right",
      disabled: index === columnCount - 1,
      apply: (data) => moveColumn(data, index, index + 1),
    },
    {
      label: "Duplicate",
      apply: (data) => duplicateColumn(data, index),
      adds: { index: index + 1, focus: false },
    },
    { label: "Clear column", apply: (data) => clearColumn(data, index) },
    {
      label: "Delete column",
      disabled: columnCount <= 1,
      apply: (data) => removeColumn(data, index),
    },
  ];
}

/** Body-row handle menu items with disabled states (exported for direct testing). */
export function buildRowMenuItems(index: number, rowCount: number): HandleMenuItem[] {
  return [
    {
      label: "Insert above",
      apply: (data) => addRow(data, index),
      adds: { index, focus: true },
    },
    {
      label: "Insert below",
      apply: (data) => addRow(data, index + 1),
      adds: { index: index + 1, focus: true },
    },
    { label: "Move up", disabled: index === 0, apply: (data) => moveRow(data, index, index - 1) },
    {
      label: "Move down",
      disabled: index === rowCount - 1,
      apply: (data) => moveRow(data, index, index + 1),
    },
    {
      label: "Duplicate",
      apply: (data) => duplicateRow(data, index),
      adds: { index: index + 1, focus: false },
    },
    { label: "Clear row", apply: (data) => clearRow(data, index) },
    { label: "Delete row", disabled: rowCount <= 1, apply: (data) => removeRow(data, index) },
  ];
}

/** The items of a handle's menu. */
export function handleMenuItems(kind: HandleMenuKind, index: number, columnCount: number, rowCount: number): HandleMenuItem[] {
  return kind === "column" ? buildColumnMenuItems(index, columnCount) : buildRowMenuItems(index, rowCount);
}

/**
 * Floating menu for a column/row pill handle: a popover-styled panel of one
 * button per item. The node view places it against the live handle with its
 * PlaceHandleMenu Mount (offset/flip/shift, as the repo's floating panels
 * do), and its furniture Mount hears the item clicks, Esc and click-away
 * (document capture listeners) — each item runs one pure mutation.
 */
export const HandleMenu = <M>(h: Html.H<M>, items: ReadonlyArray<HandleMenuItem>, kind: HandleMenuKind) =>
  h.div
    .attrs({ contenteditable: "false", "data-table-handle-menu": kind })
    .class(
      "z-[var(--ds-z-popover)] w-44 rounded-[var(--radius)] border bg-popover p-1 text-[length:var(--ds-font-size-ui-lg)] text-popover-foreground shadow-[var(--ds-shadow-glass)]",
    )
    .children(
      items.map((item) =>
        h.button
          .key(item.label)
          .attr("type", "button")
          .disabled(item.disabled === true)
          .class(
            cn(
              "flex w-full items-center rounded-[var(--radius)] px-2 py-1.5 text-left hover:bg-muted disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent",
              TABLE_CONTROL_FOCUS_CLASS,
            ),
          )
          .children(item.label)
      ),
    );

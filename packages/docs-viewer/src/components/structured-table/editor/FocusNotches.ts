import type { Html } from "@effect/ui/html";
import { Schema } from "effect";

/** A tick's center point in surface coordinates. */
export const NotchPoint = Schema.Struct({ left: Schema.Number, top: Schema.Number });
export type NotchPoint = typeof NotchPoint.Type;

/**
 * Notion's focused-cell position markers: while a cell holds focus, a small
 * gray horizontal tick (16×2) sits centered on the top edge of the focused
 * cell's column, and a vertical tick (2×16) centered on the left edge of its
 * row. Purely visual overlay furniture — `pointer-events-none`, never
 * editable; the whole-cell accent ring itself is the th/td's
 * `:focus-within` treatment (TableGrid).
 */
export const FocusNotches = <M>(h: Html.H<M>, ticks: { columnTick: NotchPoint | null; rowTick: NotchPoint | null }) => [
  ticks.columnTick &&
  h.div
    .key("notch-column")
    .attrs({ contenteditable: "false", "data-table-focus-notch": "column" })
    .class("pointer-events-none absolute z-2 h-[var(--ds-border-width-focus)] w-4 -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground/50")
    .style({ left: `${ticks.columnTick.left}px`, top: `${ticks.columnTick.top}px` }),
  ticks.rowTick &&
  h.div
    .key("notch-row")
    .attrs({ contenteditable: "false", "data-table-focus-notch": "row" })
    .class("pointer-events-none absolute z-2 h-4 w-[var(--ds-border-width-focus)] -translate-x-1/2 -translate-y-1/2 rounded-full bg-muted-foreground/50")
    .style({ left: `${ticks.rowTick.left}px`, top: `${ticks.rowTick.top}px` }),
];

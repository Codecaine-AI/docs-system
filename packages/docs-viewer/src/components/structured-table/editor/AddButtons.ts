import type { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { PlusIcon } from "../../../effect-ui/icons";
import { cn } from "../../../ui/cn";
import { TABLE_CONTROL_FOCUS_CLASS } from "./Handles";

const BAR_BASE_CLASSES =
  "absolute z-2 flex items-center justify-center rounded-[var(--radius)] bg-muted/50 text-muted-foreground transition-opacity duration-200 ease-[var(--ds-motion-easing-decelerate)] hover:bg-muted";

/** Hover dwell before an add bar shows its tooltip (matches Notion's feel). */
export const ADD_BAR_TOOLTIP_DELAY_MS = 400;

/** The three append affordances: the right bar, the bottom bar and the corner. */
export const AddBar = Schema.Literals(["column", "row", "both"]);
export type AddBar = typeof AddBar.Type;

const TOOLTIP_CLASSES =
  // w-max: the bars are only 16px wide, so an absolutely positioned tooltip
  // would otherwise shrink-to-fit against that containing block.
  "pointer-events-none absolute z-[var(--ds-z-popover)] w-max whitespace-nowrap rounded-[var(--radius)] px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] shadow-[var(--ds-shadow-glass)] bg-[color:var(--ds-color-text-ink)] text-[color:var(--ds-color-surface-page)]";

function barVisibility(forced: boolean): string {
  return forced ? "opacity-100" : "opacity-0 hover:opacity-100";
}

/** One bold-lead tooltip line ("Click to add a new column"). */
type TooltipLine = { lead: string; rest: string };

const BarTooltip = <M>(h: Html.H<M>, lines: ReadonlyArray<TooltipLine>, placementClasses: string) =>
  h.span
    .key("tooltip")
    .attrs({ contenteditable: "false", "data-table-add-tooltip": "" })
    .class(cn(TOOLTIP_CLASSES, placementClasses))
    .children(
      lines.map((line) =>
        h.span.key(line.lead).class("block").children(h.span.class("font-semibold").children(line.lead), line.rest)
      ),
    );

const BAR_TOOLTIPS: Record<AddBar, { lines: ReadonlyArray<TooltipLine>; placement: string }> = {
  column: {
    placement: "right-full top-1/2 mr-2 -translate-y-1/2 text-left",
    lines: [
      { lead: "Click", rest: " to add a new column" },
      { lead: "Drag", rest: " to add or remove columns" },
    ],
  },
  row: {
    placement: "left-1/2 top-full mt-2 -translate-x-1/2 text-left",
    lines: [
      { lead: "Click", rest: " to add a new row" },
      { lead: "Drag", rest: " to add or remove rows" },
    ],
  },
  both: {
    placement: "right-full top-1/2 mr-2 -translate-y-1/2 text-left",
    lines: [{ lead: "Click", rest: " to add a new column and row" }],
  },
};

const BAR_ATTRS: Record<AddBar, { label: string; data: string; classes: string }> = {
  column: { label: "Add column", data: "data-table-add-column", classes: "cursor-col-resize -right-4.5 top-0 h-full w-4" },
  row: { label: "Add row", data: "data-table-add-row", classes: "cursor-row-resize -bottom-4.5 left-0 h-4 w-full" },
  both: { label: "Add column and row", data: "data-table-add-both", classes: "cursor-nwse-resize -bottom-4.5 -right-4.5 h-4 w-4" },
};

/**
 * The three Notion-style append affordances, absolutely positioned 2px
 * outside the table edges inside the surface div: a full-height 16px bar on
 * the right (columns), a full-width 16px bar on the bottom (rows), and a 16px
 * corner square (both). Invisible at rest; each bar fades in when itself
 * hovered, and the right/bottom bars also light up while the pointer is on
 * the last column/row of the grid.
 *
 * The right/bottom bars read as "expand": col/row-resize cursors, and their
 * mousedown feeds the add drag of the node view's furniture Mount — a plain
 * click (inside the drag dead zone) still appends exactly one, while
 * dragging adds/removes live. Dwelling ~400ms pops a dark two-line tooltip
 * explaining both (`tooltip` names the bar whose tooltip shows). The corner
 * stays a plain click.
 */
export const AddButtons = <M>(
  h: Html.H<M>,
  options: {
    readonly lastColumnHovered: boolean;
    readonly lastRowHovered: boolean;
    readonly tooltip: AddBar | null;
    readonly onEnter: (bar: AddBar) => M;
    readonly onLeave: (bar: AddBar) => M;
  },
) => {
  const forced: Record<AddBar, boolean> = {
    column: options.lastColumnHovered,
    row: options.lastRowHovered,
    both: false,
  };
  return (["column", "row", "both"] as const).map((bar) => {
    const attrs = BAR_ATTRS[bar];
    const tooltip = BAR_TOOLTIPS[bar];
    return h.button
      .key(`add-${bar}`)
      .attrs({ type: "button", contenteditable: "false", "aria-label": attrs.label, [attrs.data]: "" })
      .class(cn(BAR_BASE_CLASSES, TABLE_CONTROL_FOCUS_CLASS, attrs.classes, barVisibility(forced[bar])))
      .on("pointerenter", options.onEnter(bar))
      .on("pointerleave", options.onLeave(bar))
      .children(
        PlusIcon(h, { "aria-hidden": "true", class: "h-3.5 w-3.5" }).key("icon"),
        options.tooltip === bar && BarTooltip(h, tooltip.lines, tooltip.placement),
      );
  });
};

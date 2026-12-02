import type { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { cn } from "../../../ui/cn";
import { CellPosition, HEADER_ROW, type Rect } from "./geometry";
import { HANDLE_ACCENT_BG_CLASS } from "./Handles";
import type { TableData } from "./mutations";

/** Inclusive cell range one birth-flash slab covers (rows may include HEADER_ROW). */
export const FlashRange = Schema.Struct({ anchor: CellPosition, head: CellPosition });
export type FlashRange = typeof FlashRange.Type;

/** How long the accent wash takes to fade to transparent. */
const BIRTH_FLASH_DURATION_MS = 600;
/** The flash ends this long after it starts if animationend never fires (hidden ancestors, test DOMs). */
export const BIRTH_FLASH_FALLBACK_MS = BIRTH_FLASH_DURATION_MS + 400;

/**
 * Flash range for just-added columns `from..to`: header through the last body
 * row. With no body rows, `rows.length - 1` IS `HEADER_ROW`, so the range
 * degrades to the header cells alone.
 */
export function columnsFlashRange(data: TableData, from: number, to: number): FlashRange {
  return {
    anchor: { row: HEADER_ROW, col: from },
    head: { row: data.rows.length - 1, col: to },
  };
}

/** Flash range for just-added rows `from..to`: the rows' full width. */
export function rowsFlashRange(data: TableData, from: number, to: number): FlashRange {
  return { anchor: { row: from, col: 0 }, head: { row: to, col: data.columns.length - 1 } };
}

/**
 * One-shot "birth flash" over freshly added columns/rows: an accent wash
 * (same accent family as DragRegionOverlay, ~14% strength) that fades to
 * transparent over BIRTH_FLASH_DURATION_MS and then goes — the visible
 * answer to "where did my new column go?" in a table with no vertical rules.
 *
 * The node view's furniture Mount measures the slabs ONCE per flash token,
 * in the render that drew the freshly added cells, and reports the slab's
 * animationend; the node view drops the flash then, with a timer fallback
 * so it can never linger. Purely visual — absolutely positioned (no layout
 * shift), `pointer-events-none`.
 */
export const BirthFlash = <M>(h: Html.H<M>, token: number, rects: ReadonlyArray<Rect>) =>
  rects.length > 0 && [
    h.el("style").key(`flash-style-${token}`).children("@keyframes docs-table-birth-flash{0%{opacity:0.14}100%{opacity:0}}"),
    ...rects.map((rect, index) =>
      h.div
        .key(`flash-${token}-${index}`)
        .attrs({ contenteditable: "false", "data-table-birth-flash": "" })
        .class(cn("pointer-events-none absolute z-3 rounded-[var(--radius)]", HANDLE_ACCENT_BG_CLASS))
        .style({
          left: `${rect.left}px`,
          top: `${rect.top}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
          // `forwards` holds the faded-out end state, so even a delayed
          // removal shows nothing.
          opacity: "0",
          animation: `docs-table-birth-flash ${BIRTH_FLASH_DURATION_MS}ms var(--ds-motion-easing-decelerate) forwards`,
        })
    ),
  ];

import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { cn } from "../../ui/cn";
import { TableCellValue } from "./cell-content";
import { tableCellKinds } from "./cell-kind";
import { TableCellContent } from "./cell-render";
import { columnCellClasses, proseMeasureClass, tableColumnFits } from "./column-layout";
import {
  TABLE_BODY_CELL_TEXT_CLASSES,
  TABLE_CELL_SPACING_CLASS,
  TABLE_COLUMN_RULE_CLASSES,
  TABLE_ELEMENT_CLASSES,
  TABLE_HEAD_CLASSES,
  TABLE_HEADER_CELL_TEXT_CLASSES,
  TABLE_ROW_HOVER_CLASSES,
  TABLE_ROW_MIN_HEIGHT_CLASS,
  TABLE_ROW_RULE_CLASSES,
  TABLE_SECTION_CLASSES,
  TABLE_WRAPPER_CLASSES,
} from "./table-classes";

export const STRUCTURED_TABLE_LABEL = "Structured Table";

export const STRUCTURED_TABLE_AGENT_DESCRIPTION =
  'A structured table rendered from typed props: { title?: string; density?: "compact" | "normal" | "relaxed"; columns: TableCell[]; rows: TableCell[][] }. A TableCell is a plain string (canonical for unmarked content) or a DeltaSpan[] carrying bold/italic/strike/code/link marks (never reference). `columns` is the header row; each entry in `rows` is one body row whose cells align positionally with `columns` (short rows are padded with empty cells). `title` is not displayed: it names the table for screen readers only. `density` is accepted for schema compatibility; visual spacing is controlled by theme tokens.';

const StructuredTableDensity = Schema.Literals(["compact", "normal", "relaxed"]);

/**
 * Whether the table's scroll frame is narrower than the table inside it —
 * i.e. whether it actually scrolls horizontally. The frame carries the
 * answer as `data-table-overflow`, which shows the pinned first column's
 * edge rule (table-classes.ts). Re-measured whenever the frame or the table
 * resizes; environments without ResizeObserver report nothing, so the frame
 * stays as it rendered. Issue it on the frame; it reports each change.
 */
export const MeasureTableOverflow = Mount.makeStream(
  "MeasureTableOverflow",
  { args: {} },
  (frame: HTMLElement) =>
    Stream.callback<boolean>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          if (typeof ResizeObserver === "undefined") return undefined;
          // The view starts with the frame not overflowing.
          let last = false;
          const measure = () => {
            const next = frame.scrollWidth > frame.clientWidth + 0.5;
            if (next === last) return;
            last = next;
            Queue.offerUnsafe(queue, next);
          };
          const observer = new ResizeObserver(measure);
          observer.observe(frame);
          const table = frame.querySelector("table");
          if (table) observer.observe(table);
          measure();
          return observer;
        }),
        (observer) => Effect.sync(() => observer?.disconnect()),
      )
    ),
);

export const StructuredTableBlockProps = Schema.Struct({
  id: Schema.String,
  title: Schema.optionalKey(Schema.String),
  density: Schema.optionalKey(StructuredTableDensity),
  columns: Schema.Array(TableCellValue),
  rows: Schema.Array(Schema.Array(TableCellValue)),
});
export type StructuredTableBlockProps = typeof StructuredTableBlockProps.Type;

const StructuredTableBlockMessage = UiSchema.TaggedEnum({
  MeasuredOverflow: { overflowing: Schema.Boolean },
});

const StructuredTableBlockDef = Html.component({
  name: "StructuredTableBlock",
  props: StructuredTableBlockProps,
  model: Schema.Struct({ overflowing: Schema.Boolean }),
  message: StructuredTableBlockMessage,
});

/**
 * Structured table block. Data arrives as structured props (no body parsing)
 * and renders as a panel that shrinks to its content: a muted header row over
 * one rule, soft row rules, and identifier cells typed mono (cell-kind.ts).
 * Columns size per column-layout.ts; past the lane the frame scrolls under a
 * pinned first column. The title is never drawn — it only names the table
 * for assistive tech. Ragged rows are padded with empty cells so every row
 * spans the full column set. Its root is the
 * `data-docs-block-type="structured-table"` section.
 */
export const StructuredTableBlock = StructuredTableBlockDef.make({
  init: () => ({ overflowing: false }),
  update: {
    MeasuredOverflow: ($, { overflowing }) => $.evolve({ overflowing }),
  },
  view: (h, model) => {
    const { id, title, columns, rows } = h.props;
    const cellKinds = tableCellKinds(rows, columns.length);
    const fits = tableColumnFits(rows, columns.length, cellKinds);
    return h.section
      .class(TABLE_SECTION_CLASSES)
      .attrs({ "data-docs-block-type": "structured-table", "data-source-id": id })
      .children(
        h.div
          .class(TABLE_WRAPPER_CLASSES)
          .attr("data-table-overflow", model.overflowing ? "" : undefined)
          .onMount(
            MeasureTableOverflow().pipe(
              Mount.map((overflowing) => StructuredTableBlockMessage.MeasuredOverflow({ overflowing })),
            ),
          )
          .children(
            h.table.class(TABLE_ELEMENT_CLASSES).attr("aria-label", title || undefined).children(
              h.thead.class(TABLE_HEAD_CLASSES).children(
                h.tr.children(
                  columns.map((column, columnIndex) =>
                    h.th
                      .key(String(columnIndex))
                      .attr("data-column-fit", fits[columnIndex])
                      .class(
                        cn(
                          TABLE_CELL_SPACING_CLASS,
                          TABLE_HEADER_CELL_TEXT_CLASSES,
                          columnIndex !== columns.length - 1 && TABLE_COLUMN_RULE_CLASSES,
                          columnCellClasses(fits[columnIndex], columnIndex, true),
                        ),
                      )
                      .children(TableCellContent(h, column))
                  ),
                ),
              ),
              h.tbody.children(
                rows.map((row, rowIndex) =>
                  h.tr
                    .key(`${id}-row-${rowIndex}`)
                    .class(
                      cn(
                        TABLE_ROW_HOVER_CLASSES,
                        TABLE_ROW_MIN_HEIGHT_CLASS,
                        rowIndex !== rows.length - 1 && TABLE_ROW_RULE_CLASSES,
                      ),
                    )
                    .children(
                      columns.map((_, columnIndex) => {
                        const measure = proseMeasureClass(fits[columnIndex]);
                        const content = TableCellContent(h, row[columnIndex] ?? "");
                        return h.td
                          .key(String(columnIndex))
                          .attr("data-cell-kind", cellKinds[rowIndex]?.[columnIndex])
                          .class(
                            cn(
                              TABLE_CELL_SPACING_CLASS,
                              TABLE_BODY_CELL_TEXT_CLASSES,
                              columnIndex !== columns.length - 1 && TABLE_COLUMN_RULE_CLASSES,
                              columnCellClasses(fits[columnIndex], columnIndex, false),
                            ),
                          )
                          .children(measure ? h.div.class(measure).children(content) : content);
                      })
                    )
                ),
              ),
            ),
          ),
      );
  },
});

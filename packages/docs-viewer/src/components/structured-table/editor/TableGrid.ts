import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import type { TableCell } from "@codecaine-ai/docs-model";
import { Effect, Queue, Schema, Stream } from "effect";
import { cn } from "../../../ui/cn";
import { TableCellValue, tableCellSpans } from "../cell-content";
import { tableCellKinds } from "../cell-kind";
import { TableCellContent } from "../cell-render";
import { columnCellClasses, proseMeasureClass, tableColumnFits } from "../column-layout";
import { MeasureTableOverflow } from "../StructuredTableDocsBlock";
import {
  TABLE_BODY_CELL_TEXT_CLASSES,
  TABLE_CELL_MIN_HEIGHT_CLASS,
  TABLE_CELL_SPACING_CLASS,
  TABLE_COLUMN_RULE_CLASSES,
  TABLE_ELEMENT_CLASSES,
  TABLE_HEAD_CLASSES,
  TABLE_HEADER_CELL_TEXT_CLASSES,
  TABLE_ROW_HOVER_CLASSES,
  TABLE_ROW_MIN_HEIGHT_CLASS,
  TABLE_ROW_RULE_CLASSES,
  TABLE_WRAPPER_CLASSES,
} from "../table-classes";
import { CELL_TEXT_CLASSES, attachCellEditors, cellLabel } from "./EditableCell";
import { HEADER_ROW } from "./geometry";
import type { TableData } from "./mutations";

/** Table data as a Schema, for props and Model fields: kept by identity, as the React props were. */
export const TableDataValue = Schema.declare(
  (value: unknown): value is TableData =>
    typeof value === "object" && value !== null &&
    Array.isArray((value as TableData).columns) && Array.isArray((value as TableData).rows),
);

/**
 * Editor-only whole-cell focus treatment: a 2px inset focus ring on the
 * enclosing th/td while its cell island holds focus. Lives here (NOT in
 * table-classes.ts) so the read renderer never carries it.
 */
const EDITOR_CELL_FOCUS_CLASS =
  "focus-within:inset-ring-[length:var(--ds-border-width-focus)] focus-within:inset-ring-[color:var(--docs-focus-ring,#0078df)]";

const TableGridMessage = UiSchema.TaggedEnum({
  HoveredCell: { row: Schema.Number, col: Schema.Number },
  LeftFrame: {},
  MeasuredOverflow: { overflowing: Schema.Boolean },
  CommittedCell: { row: Schema.Number, col: Schema.Number, value: TableCellValue },
  FocusedCell: { row: Schema.Number, col: Schema.Number },
  BlurredCell: {},
  ChangedLiveEmpty: { row: Schema.Number, col: Schema.Number, empty: Schema.NullOr(Schema.Boolean) },
  PressedUndo: {},
  PressedRedo: {},
});
type TableGridMessage = typeof TableGridMessage.Type;

export const TableGridEvents = UiSchema.TaggedEnum({
  CommittedHeader: { col: Schema.Number, value: TableCellValue },
  CommittedCell: { row: Schema.Number, col: Schema.Number, value: TableCellValue },
  /** The pointer entered a cell (header row = HEADER_ROW). */
  HoveredCell: { row: Schema.Number, col: Schema.Number },
  /** The pointer left the grid's frame. */
  LeftGrid: {},
  /** A cell took focus (header row = HEADER_ROW) — drives the node view's focus notches. */
  FocusedCell: { row: Schema.Number, col: Schema.Number },
  BlurredCell: {},
  /** Mod-Z inside a cell, after its pending edit committed: the editor's history should undo. */
  RequestedUndo: {},
  RequestedRedo: {},
});

/**
 * The cell editors of an edit-mode grid, on its `<table>` (EditableCell.ts
 * `attachCellEditors`): it reports commits, focus, the live editors'
 * emptiness and the history keys, and follows each new `data`.
 */
const AttachCellEditors = Mount.makeStream(
  "AttachCellEditors",
  { args: { data: TableDataValue, historyRevision: Schema.Number } },
  (table: HTMLTableElement, { data, historyRevision }, changes) =>
    Stream.callback<TableGridMessage>((queue) =>
      Effect.gen(function*() {
        const send = (message: TableGridMessage) => void Queue.offerUnsafe(queue, message);
        const editors = yield* Effect.acquireRelease(
          Effect.sync(() =>
            attachCellEditors(table, data, {
              commit: (row, col, value) => send(TableGridMessage.CommittedCell({ row, col, value })),
              focus: (row, col, focused) =>
                send(focused ? TableGridMessage.FocusedCell({ row, col }) : TableGridMessage.BlurredCell()),
              liveEmpty: (row, col, empty) => send(TableGridMessage.ChangedLiveEmpty({ row, col, empty })),
              undo: () => send(TableGridMessage.PressedUndo()),
              redo: () => send(TableGridMessage.PressedRedo()),
            })
          ),
          (editors) => Effect.sync(() => editors.destroy()),
        );
        let revision = historyRevision;
        // `changes` starts with the args the editors were attached with.
        yield* changes.pipe(
          Stream.drop(1),
          Stream.runForEach((next) =>
            Effect.sync(() => {
              editors.sync(next.data, next.historyRevision !== revision);
              revision = next.historyRevision;
            })
          ),
          Effect.forkScoped,
        );
      })
    ),
);

const TableGridProps = Schema.Struct({
  data: TableDataValue,
  editable: Schema.Boolean,
  /** Counts the undos and redos asked for in a cell: a new one makes the cells take `data` again. */
  historyRevision: Schema.optionalKey(Schema.Number),
  /** The block title: never drawn, it names the table for assistive tech. */
  ariaLabel: Schema.optionalKey(Schema.String),
});

const TableGridDef = Html.component({
  name: "TableGrid",
  props: TableGridProps,
  model: Schema.Struct({
    overflowing: Schema.Boolean,
    /** The live editors' emptiness by `"row:col"`: a cell with a key has a live editor. */
    live: Schema.Record(Schema.String, Schema.Boolean),
  }),
  message: TableGridMessage,
  events: TableGridEvents,
});

const liveKey = (row: number, col: number) => `${row}:${col}`;

/**
 * An edit-mode cell: the wrapper (`relative cursor-text`, `data-cell-live`
 * while its editor is mounted) around the cell element, which the cell
 * editors fill (EditableCell.ts). Header cells show a muted ghost label while
 * EMPTY — driven by the live editor's emptiness, else by the committed value —
 * so it hides the instant a character lands and returns the instant the cell
 * clears. Keys keep the cell element's node when the ghost comes and goes.
 */
const EditingCell = <M>(
  h: Html.H<M>,
  cell: { value: TableCell; row: number; col: number; placeholder: string | undefined; live: boolean | undefined },
) =>
  h.div
    .key("edit")
    .class("relative cursor-text")
    .attr("data-cell-live", cell.live === undefined ? undefined : "")
    .children(
      cell.placeholder !== undefined && (cell.live ?? tableCellSpans(cell.value).length === 0) &&
        h.span
          .key("placeholder")
          .attrs({ "aria-hidden": "true", "data-cell-placeholder": "" })
          .class("pointer-events-none absolute left-0 top-0 select-none text-muted-foreground/60")
          .children(cell.placeholder),
      h.div
        .key("cell")
        .attrs({ role: "textbox", "aria-multiline": "true", "aria-label": cellLabel(cell.row, cell.col), tabindex: "0" })
        .class(CELL_TEXT_CLASSES),
    );

/** Read-mode cell: static inline-mark rendering, same element contract (role/aria/classes) so measurement and queries keep working. */
const StaticCell = <M>(h: Html.H<M>, value: TableCell, row: number, col: number) =>
  h.div
    .key("read")
    .attrs({ role: "textbox", "aria-multiline": "true", "aria-readonly": "true", "aria-label": cellLabel(row, col) })
    .class(cn(TABLE_CELL_MIN_HEIGHT_CLASS, "whitespace-pre-wrap break-words rounded-[var(--radius)] outline-none"))
    .children(TableCellContent(h, value));

/**
 * The editable structured-table grid: the exact `<table>` structure and
 * classes of the read renderer (table-classes.ts), with every header/body
 * cell swapped for an editable cell. Data in, events out — no ProseMirror
 * knowledge; the node view owns persistence, hover state, and the overlay
 * furniture around it. It renders again only when its props change, so the
 * node view's hover and furniture state never redraws the cells.
 */
export const TableGrid = TableGridDef.make({
  init: () => ({ overflowing: false, live: {} }),
  update: {
    HoveredCell: ($, { row, col }) => $.emit(TableGridEvents.HoveredCell({ row, col })),
    LeftFrame: ($) => $.emit(TableGridEvents.LeftGrid()),
    MeasuredOverflow: ($, { overflowing }) => $.evolve({ overflowing }),
    CommittedCell: ($, { row, col, value }) =>
      $.emit(
        row === HEADER_ROW
          ? TableGridEvents.CommittedHeader({ col, value })
          : TableGridEvents.CommittedCell({ row, col, value }),
      ),
    FocusedCell: ($, { row, col }) => $.emit(TableGridEvents.FocusedCell({ row, col })),
    BlurredCell: ($) => $.emit(TableGridEvents.BlurredCell()),
    ChangedLiveEmpty: ($, { row, col, empty }) =>
      $.evolve({
        live: (live) => {
          const key = liveKey(row, col);
          if (empty === null) {
            if (!(key in live)) return live;
            const { [key]: _gone, ...rest } = live;
            return rest;
          }
          return live[key] === empty ? live : { ...live, [key]: empty };
        },
      }),
    PressedUndo: ($) => $.emit(TableGridEvents.RequestedUndo()),
    PressedRedo: ($) => $.emit(TableGridEvents.RequestedRedo()),
  },
  view: (h, model) => {
    const { data, editable, ariaLabel, historyRevision = 0 } = h.props;
    const cellKinds = tableCellKinds(data.rows, data.columns.length);
    const fits = tableColumnFits(data.rows, data.columns.length, cellKinds);
    const lastCol = data.columns.length - 1;
    const cell = (value: TableCell, row: number, col: number, placeholder: string | undefined) =>
      editable
        ? EditingCell(h, { value, row, col, placeholder, live: model.live[liveKey(row, col)] })
        : StaticCell(h, value, row, col);
    const table = h.table.class(TABLE_ELEMENT_CLASSES).attr("aria-label", ariaLabel || undefined);
    return h.div
      .class(TABLE_WRAPPER_CLASSES)
      .attr("data-table-overflow", model.overflowing ? "" : undefined)
      .on("pointerleave", TableGridMessage.LeftFrame())
      .onMount(
        MeasureTableOverflow().pipe(Mount.map((overflowing) => TableGridMessage.MeasuredOverflow({ overflowing }))),
      )
      .children(
        (editable ? table.onMount(AttachCellEditors({ data, historyRevision })) : table).children(
          // The header row is the block grip's anchor; body rows own the row
          // pills, so the grip hides over them (editor/views/drag-handle.ts).
          h.thead.class(TABLE_HEAD_CLASSES).children(
            h.tr.attr("data-docs-grip-anchor", "").children(
              data.columns.map((column, columnIndex) =>
                h.th
                  .key(String(columnIndex))
                  .attr("data-column-fit", fits[columnIndex])
                  .class(
                    cn(
                      TABLE_CELL_SPACING_CLASS,
                      TABLE_HEADER_CELL_TEXT_CLASSES,
                      columnIndex !== lastCol && TABLE_COLUMN_RULE_CLASSES,
                      columnCellClasses(fits[columnIndex], columnIndex, true),
                      editable && EDITOR_CELL_FOCUS_CLASS,
                    ),
                  )
                  .on("pointerenter", TableGridMessage.HoveredCell({ row: HEADER_ROW, col: columnIndex }))
                  .children(cell(column, HEADER_ROW, columnIndex, `Column ${columnIndex + 1}`))
              ),
            ),
          ),
          h.tbody.attr("data-docs-grip-hide", "").children(
            data.rows.map((row, rowIndex) =>
              h.tr
                .key(String(rowIndex))
                .class(
                  cn(
                    TABLE_ROW_HOVER_CLASSES,
                    TABLE_ROW_MIN_HEIGHT_CLASS,
                    rowIndex !== data.rows.length - 1 && TABLE_ROW_RULE_CLASSES,
                  ),
                )
                .children(
                  data.columns.map((_, columnIndex) =>
                    h.td
                      .key(String(columnIndex))
                      .attr("data-cell-kind", cellKinds[rowIndex]?.[columnIndex])
                      .class(
                        cn(
                          TABLE_CELL_SPACING_CLASS,
                          TABLE_BODY_CELL_TEXT_CLASSES,
                          columnIndex !== lastCol && TABLE_COLUMN_RULE_CLASSES,
                          columnCellClasses(fits[columnIndex], columnIndex, false),
                          editable && EDITOR_CELL_FOCUS_CLASS,
                        ),
                      )
                      .on("pointerenter", TableGridMessage.HoveredCell({ row: rowIndex, col: columnIndex }))
                      .children(
                        h.div
                          .class(proseMeasureClass(fits[columnIndex]))
                          .children(cell(row[columnIndex] ?? "", rowIndex, columnIndex, undefined)),
                      )
                  ),
                )
            ),
          ),
        ),
      );
  },
});

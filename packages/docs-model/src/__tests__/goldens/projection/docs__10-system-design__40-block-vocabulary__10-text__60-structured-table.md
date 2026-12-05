The structured-table family owns one block type, `structured-table`: a columns × rows grid of rich-text cells stored in typed props. Each cell is a plain string or a span array carrying inline marks. Use it only when each row compares the same fields and no other typed block or short list fits. A comparison matrix or a grid that agents edit cell by cell fits it.

## Writing a Table

A reader looks up a row by its first cell and reads across it. Because the renderer never draws `title`, a heading or lead sentence before the table must name what the rows show.

- **Rows**

  - Give each row a unique short key in the first column. Merge rows that share a key, or add a qualifier.

  - Order rows consistently, such as source order, and name that order before the table.

- **Columns**

  - Give each column one property, in the same form and unit in every cell.

  - Mark each literal name, path, flag or value as code in every row.

  - Keep a flag and its value in one code span, such as `--root <path>`.

- **Cells**

  - Keep each cell to one value or a short phrase.

  - Put an explanation, a list or a condition in the text before or after the table.

  - Give None one meaning in a column. When a value is missing for a reason, such as a required option, write the reason.

## Example

A live instance of the type, the `docs-system-classic` repo theme's five structured-table overrides (`themes/docs-system-classic/components/structured-table.json`), with code-marked CSS-variable cells:

**docs-system-classic theme structured-table overrides**

| Key | CSS variable | Value |
| --- | --- | --- |
| headerRuleWidth | `--docs-table-header-rule-width` | 1.5px |
| cellPaddingY | `--docs-table-cell-pad-y` | 12px |
| rowRuleOpacity | `--docs-table-row-rule-opacity` | 0.8 |
| handleOffset | `--docs-table-handle-offset` | 16px |
| selectionPadding | `--docs-table-selection-pad` | 4px |

## State Schema

**StructuredTableState** — packages/docs-model/src/components/structured-table/state.ts#StructuredTableState

```
title?: string  # Not drawn on screen. Screen readers read it from aria-label, and the agent markdown view prints it as a bold line.
columns: TableCell[]  # Header cells in order. Each TableCell is a plain string or a span array supporting bold, italic, strike, code, and link marks.
rows: TableCell[][]  # One cell array per row. Actions normalize each row to the column count, and unmarked cells store as plain strings.
density?: "compact" | "normal" | "relaxed"  # Accepted by the schema, but ignored by the renderer. Spacing comes from theme tokens.
```

```json
{
  "title": "Registry kinds",
  "columns": [
    "Key",
    "Kind"
  ],
  "rows": [
    [
      "headerRuleWidth",
      "length"
    ],
    [
      [
        {
          "insert": "rowRuleOpacity",
          "attributes": {
            "code": true
          }
        }
      ],
      "number"
    ]
  ]
}
```

All state is four typed props, with `carriesText: false`, no `text` key. The schema is a closed TypeBox object. The contract is State schema.

```ts
export const StructuredTableState = Type.Object(
  {
    title: Type.Optional(Type.String()),
    columns: Type.Array(TableCellSchema),
    rows: Type.Array(Type.Array(TableCellSchema)),
    density: Type.Optional(
      Type.Union([
        Type.Literal("compact"),
        Type.Literal("normal"),
        Type.Literal("relaxed"),
      ]),
    ),
  },
  { additionalProperties: false },
);
```
> **L3 (Plain title):** The optional title is always a plain string with no cell marks.
> **L4-5 (Cell union):** TableCellSchema allows a plain string or marked spans using bold, italic, strike, code, and link. Reference marks are invalid.
> **L14 (Closed schema):** additionalProperties: false rejects unknown props during validation.

Header and body cells accept `bold`, `italic`, `strike`, `code`, and `link` marks, and reject `reference` chips. `checkStructuredTableProps` rejects span arrays without attributed spans so every unmarked cell stores as a plain string.

## Typed Actions

Five verbs cover the grid and form the family's whole agent write surface for cells. Each action validates, applies against the block's current props, and returns a shallow props patch. Rejections come back at `$.params.<name>` (an out-of-range index, a duplicate or unknown column name) without touching the document. The contract is Typed actions.

- Pass either `column` (name) or `columnIndex` (position), never both. Name checks match the header's plain text.

- `addColumn` rejects a duplicate name and back-fills existing rows with `fill` (default the empty string). Row and column inserts default to the end.

- `addRow` pads or truncates `cells` to the column count. The column actions re-normalize every row on the way through.

- Cell parameters (`value`, `cells`, `name`, `fill`) accept inline markdown parsed by `parseTableCellInput`. Unmarked input stays a plain string.

- Page and source links downgrade to plain `link` marks because cells forbid `reference` chips.

**structured-table row and column actions**

```
[action] structured-table.addRow(cells: string[], index?: integer) -> StructuredTablePatch  # Insert a row with inline markdown cells, padded or truncated to the column count. Index defaults to the end.
  cells: string[]  # Cell values in column order as inline markdown strings.
  index?: integer  # Zero-based insert position in [0, rows.length]. Defaults to the end.
  Example call:
    structured-table.addRow({
      cells: ["bg", "`--docs-table-bg`", "color"],
    })
  Returns StructuredTablePatch:
    rows: TableCell[][]  # Updated rows array with each row normalized to the column count.
  Example:
    {
      "rows": [
        ["bg", [{ "insert": "--docs-table-bg", "attributes": { "code": true } }], "color"]
      ]
    }
[action] structured-table.removeRow(index: integer) -> StructuredTablePatch  # Remove the row at the given index.
  index: integer  # Zero-based index of the row to remove.
  Example call:
    structured-table.removeRow({
      index: 0,
    })
  Returns StructuredTablePatch:
    rows: TableCell[][]  # Updated rows array without the removed row.
  Example:
    {
      "rows": []
    }
[action] structured-table.updateCell(rowIndex: integer, column?: string, columnIndex?: integer, value: string) -> StructuredTablePatch  # Set one cell to inline markdown, addressing the column by name or index.
  rowIndex: integer  # Zero-based index of the target row.
  column?: string  # Target column header name. Supply either column or columnIndex.
  columnIndex?: integer  # Zero-based target column position. Supply either column or columnIndex.
  value: string  # New cell value as inline markdown. Plain text stays a string.
  Example call:
    structured-table.updateCell({
      rowIndex: 0,
      column: "Value",
      value: "`12px`",
    })
  Returns StructuredTablePatch:
    rows: TableCell[][]  # Updated rows array containing the edited cell.
  Example:
    {
      "rows": [
        ["cellPaddingY", [{ "insert": "12px", "attributes": { "code": true } }]]
      ]
    }
[action] structured-table.addColumn(name: string, index?: integer, fill?: string) -> StructuredTablePatch  # Insert a column at index (default end), filling existing rows with fill. Name and fill accept inline markdown.
  name: string  # Unique column header label as inline markdown.
  index?: integer  # Zero-based insert position in [0, columns.length]. Defaults to the end.
  fill?: string  # Inline markdown value inserted into existing rows. Defaults to empty string.
  Example call:
    structured-table.addColumn({
      name: "Default",
      fill: "1px",
    })
  Returns StructuredTablePatch:
    columns: TableCell[]  # Updated header cell list including the new column.
    rows: TableCell[][]  # Updated rows array extended with the fill value.
  Example:
    {
      "columns": ["Key", "Default"],
      "rows": [["borderWidth", "1px"]]
    }
[action] structured-table.removeColumn(column?: string, columnIndex?: integer) -> StructuredTablePatch  # Remove a column by name or position, shrinking every row.
  column?: string  # Header name of the column to remove. Supply either column or columnIndex.
  columnIndex?: integer  # Zero-based position of the column to remove. Supply either column or columnIndex.
  Example call:
    structured-table.removeColumn({
      column: "Default",
    })
  Returns StructuredTablePatch:
    columns: TableCell[]  # Updated header cell list without the removed column.
    rows: TableCell[][]  # Updated rows array with that column stripped from each row.
  Example:
    {
      "columns": ["Key"],
      "rows": [["borderWidth"]]
    }
```

## Doc Renderer

Read and edit views share one bordered grid with a sunken, weight-600 header row over a 2px rule. Strong 1px rules split body rows, and a hover wash highlights the active row. First-column sans cells render at weight 500 for fast row scanning.

Column rules default to `0px` and inherit row-rule color and opacity when widened through `--docs-table-column-rule-width`. The renderer never prints `title` and passes it only to `aria-label`.

### Column Sizing and Code Spans

Every cell is padded on both sides so text never touches a rule. Columns size to their content, as Block Widths and Lanes describes.

- A text column stays on one line while its longest cell has 24 characters or fewer.

- One prose column wraps at 60ch and never gets narrower than 30ch.

- A second sentence column also wraps at 60ch. Other long columns wrap at 30ch, so the prose column gets the spare width.

- The first column stays pinned when the table scrolls.

Both `StructuredTableDocsBlock.ts` and the editable grid import styles from `table-classes.ts` so the two surfaces match. Each header keeps at least 60px of width, and malformed blocks render the invalid-block placeholder.

Inline code in cells renders as plain mono text without a chip, 0.5px under body size. Code spans up to 40 characters break only after `,` or `|`, keeping `--root <path>` on one line. Column rules live in `column-layout.ts`, and code rules live in `cell-render.ts`.

### Layout Fit Warnings

The `layout.table-fit` warning checks each table at stock theme settings using bundled Inter and IBM Plex Mono metrics. Like other rules in Lints and Checks, it advises without blocking saves. It flags two cases.

- **On screen**

  - The columns' narrowest widths add up to more than the block's width, 1100px at the top level of a page, so the table scrolls sideways.

  - A column that stays on one line counts its whole text, and a wrapping column counts its longest word or code piece.

- **In PDF export**

  - Every column gets an equal share of the 688px printable width, and most text wraps anywhere.

  - Unbreakable code pieces and non-wrapping column cells overflow when wider than their column share.

In the editor, the block mounts as a ProseMirror atom leaf with an editable `editor-node-view.ts` grid. Structured tables have no slash-menu entry and enter a page through agent ops or existing content.

### Editing

Hover controls manage rows and columns inside the editor grid.

- Add bars sit outside the right and bottom edges, plus a corner square that adds both. Click adds one, and drag adds or trims empty tracks.

- Hovering a column shows a six-dot grab handle above it. Body rows get one on the left.

- Click a grab handle to select that track and open its insert, move, duplicate, clear, or delete menu.

- Drag a handle to reorder it with a live preview, dimmed source, and accent drop line.

- Single adds focus the new cell and flash an accent highlight. Empty headers show a muted "Column N" placeholder in edit mode.

Each cell hosts its own mini rich-text editor: a single paragraph carrying the five cell marks, with hard breaks as in-cell newlines.

- Marks apply through the main editor's keyboard shortcuts (`Cmd+B`, `Cmd+I`, strike, `Cmd+E` for code).

- Input rules auto-convert `**bold**` and backtick code while typing. The italic and strike input rules are off, matching the main editor.

- Pasting a URL over a selection creates a link. Cells use no separate link popover or floating toolbar.

- Use `Tab` or `Shift-Tab` to step across cells, `Enter` to move down, `Shift-Enter` for a newline, and `Escape` to exit.

- `Cmd+A` selects only the cell's contents, never the document. `Cmd+Z` / `Cmd+Shift+Z` commit pending text and forward to the editor's history, so table edits undo and redo like any other.

- The focused cell draws a 2px accent outline plus small gray notches on its column's top edge and row's left edge.

The header row has column handles only and cannot be deleted, and the editor keeps at least one column. Structural actions commit focused cell edits first so moves preserve text. Every grid edit emits one `updateBlock` op replacing `columns` and `rows` through the standard validation and undo pipeline.

## Agent Renderer

The agent projection (`agent-view.ts`) prints an optional `**<title>**` line followed by a markdown pipe table. Cell marks project as inline markdown so reads round-trip cleanly with writes. The example table above projects as shown below.

```markdown
**docs-system-classic theme structured-table overrides**

| Key | CSS variable | Value |
| --- | --- | --- |
| headerRuleWidth | `--docs-table-header-rule-width` | 1.5px |
| cellPaddingY | `--docs-table-cell-pad-y` | 12px |
| rowRuleOpacity | `--docs-table-row-rule-opacity` | 0.8 |
| handleOffset | `--docs-table-handle-offset` | 16px |
| selectionPadding | `--docs-table-selection-pad` | 4px |
```
> **L1 (Title line):** The optional title projects as one bold line above the table.
> **L5-9 (Cells):** Plain-string cells pass through verbatim; span cells render their marks as inline markdown — here the code mark's backticks.

## Theme

This block reads `components/structured-table.json` from the active theme folder, defaulting to the Global theme at `~/.local/state/codecaine-docs/themes/global/`. Each value is one string or a `{ light, dark }` pair validated against `THEME_TOKEN_REGISTRY`. The registry declares 31 color, length, and number tokens for the style rail. See Theming for the contract.

| Key | CSS variable | Styles |
| --- | --- | --- |
| border | --docs-table-border | Outer table border color |
| borderWidth | --docs-table-border-width | Outer border thickness (0 to 4px) |
| radius | --docs-table-radius | Outer corner radius (follows global radius) |
| bg | --docs-table-bg | Table body background color |
| headerBg | --docs-table-header-bg | Header row background color |
| headerFg | --docs-table-header-fg | Header text color |
| headerTextSize | --docs-table-header-text-size | Header text size (10 to 24px) |
| headerWeight | --docs-table-header-weight | Header font weight (300 to 900) |
| headerRule | --docs-table-header-rule | Header bottom rule color |
| headerRuleWidth | --docs-table-header-rule-width | Header bottom rule thickness (0 to 4px) |
| headerRuleOpacity | --docs-table-header-rule-opacity | Header rule opacity (0 to 1, default 1) |
| rowRule | --docs-table-row-rule | Body row divider color |
| rowRuleWidth | --docs-table-row-rule-width | Body row divider thickness (0 to 3px) |
| rowRuleOpacity | --docs-table-row-rule-opacity | Body row divider opacity (0 to 1, default 1) |
| columnRule | --docs-table-column-rule | Column divider color (defaults to rowRule) |
| columnRuleWidth | --docs-table-column-rule-width | Column divider thickness (default 0px) |
| columnRuleOpacity | --docs-table-column-rule-opacity | Column divider opacity (defaults to rowRuleOpacity) |
| rowHoverBg | --docs-table-row-hover-bg | Body row hover background wash color |
| cellPaddingY | --docs-table-cell-pad-y | Vertical cell padding (4 to 24px) |
| cellPaddingX | --docs-table-cell-pad-x | Horizontal cell padding (8 to 32px) |
| rowMinHeight | --docs-table-row-min-height | Minimum body row height (0 to 96px) |
| fontSize | --docs-table-font-size | Body cell font size (10 to 24px) |
| lineHeight | --docs-table-line-height | Cell line height multiplier (1 to 2.2) |
| bodyWeight | --docs-table-body-weight | Body cell font weight (300 to 900) |
| fg | --docs-table-fg | Body cell text color |
| keyFg | --docs-table-key-fg | First-column mono identifier color |
| leadFg | --docs-table-lead-fg | First-column sans title color |
| leadWeight | --docs-table-lead-weight | First-column sans title weight (300 to 900) |
| handleRadius | --docs-table-handle-radius | Grab handle corner radius (0 to 10px) |
| handleOffset | --docs-table-handle-offset | Grab handle offset from table edge (4 to 20px) |
| selectionPadding | --docs-table-selection-pad | Selection outline outward padding (default 3px) |

## Agent Adapter

The family uses the default adapter with local apply handlers for all five actions. Each edit travels as a `componentAction` op naming the block, action key, and parameters. The kernel (`doc-ops.ts`) validates parameters, runs apply, and commits the returned patch through `updateBlock`. See Agent adapter for the contract.

Edit cells through the actions, never by hand-patching the `rows` array. Actions validate, normalize row widths, and return undo inverses.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Enforcement | What It Checks |
| --- | --- | --- |
| `structured-table.cell-density` | Rules gate | Keep every table cell to 40 words or fewer |
| `structured-table.column-cap` | Rules gate | Keep structured tables to at most 6 columns |
| `structured-table.empty-rows` | Rules gate | Include at least one data row in every structured table |
| `structured-table.header-names` | Rules gate | Give every column a unique, non-empty header label |
| `layout.table-fit` | Rules advise | Keep column headers short and cells concise so the table fits the wide lane |
| `structured-table.single-row` | Rules advise | Use a sentence, callout, or state-shape for one item unless comparing multiple items |
| `judge.table-prose-duplication` | Judge advise | Do not restate table rows as prose bullets above or below the table |
| `judge.table-wrong-block` | Judge advise | Use state-shape for nested field definitions, file-tree for folder listings, and process-outline for sequences |

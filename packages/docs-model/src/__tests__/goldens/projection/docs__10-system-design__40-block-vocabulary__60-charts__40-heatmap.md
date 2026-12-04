A heatmap (`chartType: "heatmap"`) on a Charts block spotlights standout cells across a 3-to-7 by 3-to-8 grid of non-negative numbers. Cell opacity encodes magnitude on a single-hue scale, and `null` marks missing data with a dashed box. Read `docs_guidance` topic `chart-heatmap` before writing one.

## Example

This heatmap highlights Monday morning save failures by setting `focal` to `Mon` and marking one missing slot as `null`.

**Chart: Failed saves by weekday and hour** (heatmap, focal Mon)

Failed saves peak on Monday mornings, when the nightly sync overlaps the first edits.

| row | 08:00 | 10:00 | 12:00 | 14:00 |
| --- | --- | --- | --- | --- |
| Mon | 41 | 22 | 9 | 6 |
| Tue | 12 | 10 | 8 | 7 |
| Wed | 11 | 9 | 7 | 5 |
| Thu | 10 | 8 | 6 | 6 |
| Fri | 9 | 7 | 5 |  |

## When to Use

Select a heatmap when every row-and-column pair holds one non-negative measure.

- **Best For**

  - Show the standout cell or row in a 3 to 7 by 3 to 8 grid of non-negative values.

- **Not For**

  - A diverging positive-and-negative scale does not fit this single-hue unsigned schema. Sparse matrices or exact lookup tables belong in Structured table.

## Data Schema

When `chartType` is `heatmap`, `ChartState.data` uses `HeatmapData`. `chartState.check` checks that `values.length` equals `rows.length` and every `values[i].length` equals `cols.length`.

**HeatmapData** — packages/docs-model/src/components/chart/state.ts#HeatmapData

```
rows: string[]  # Unique row labels drawn along the left edge. The `focal` field names one row.
cols: string[]  # Unique column labels drawn centered across the top.
values: (number | null)[][]  # Row-major grid matching `rows.length` by `cols.length`. Numeric cells must be 0 or greater, and `null` marks no data.
```

```json
{
  "rows": [
    "Mon",
    "Tue",
    "Wed",
    "Thu",
    "Fri"
  ],
  "cols": [
    "08:00",
    "10:00",
    "12:00",
    "14:00"
  ],
  "values": [
    [
      41,
      22,
      9,
      6
    ],
    [
      12,
      10,
      8,
      7
    ],
    [
      11,
      9,
      7,
      5
    ],
    [
      10,
      8,
      6,
      6
    ],
    [
      9,
      7,
      5,
      null
    ]
  ]
}
```

## Caps and Lint Rules

A non-blank heatmap must have 3 to 7 rows and 3 to 8 columns. Six rules check heatmaps.

**Heatmap lint rules**

| Rule ID | Policy | Limit |
| --- | --- | --- |
| `chart.cap` | Gate | At most 7 `rows` and 8 `cols` |
| `chart.min` | Gate | At least 3 `rows` and 3 `cols` on a non-blank chart |
| `chart.text` | Gate | Non-empty `title` (60 UTF-16 units max) and non-empty `summary` |
| `chart.unique-id` | Gate | Unique names in `data.rows` and unique names in `data.cols` |
| `chart.focal` | Gate | Must match a row name in `data.rows` |
| `judge.diagram-readable` | Advise | Flags clipped or identically truncated row and column headers on the rendered PNG |

## How It Draws

`renderHeatmap` in `heatmap.ts` paints a rounded-cell matrix with high-contrast cell values.

- **Cells and Opacity Scale**

  - Cells step up to 88 units across and 28 (narrow) or 32 (wide) units down. After the 2-unit gap, each rounded rectangle (`rx: 2`) is at most 86 units wide and 26 (narrow) or 30 (wide) units high.

  - Opacity maps linearly from `0.08` at 0 to `1` at the grid maximum, or stays `0.08` when all numeric cells are 0. A `null` cell draws an unfilled dashed box (`3 2`) with an SVG `title` naming the row, column, and `no data`.

- **Focal Row**

  - Regular rows fill with `ink` opacity. The `focal` row fills with `accent` opacity and bolds its row label.

  - Heatmaps draw no legend.

- **Headers and Value Halos**

  - Column headers center above the grid, and row headers right-align on the left (up to 96 narrow or 160 wide units).

  - Numeric values print centered inside each cell that has 6 units to spare. A 3-unit `--docs-page` (`#fdfdfd`) halo keeps muted text readable over dark cells.

## Agent Guidance

Agents read `docs_guidance` with topic `chart-heatmap` on the Agent surface before writing this chart type. The compact topic text is assembled from `packages/docs-model/src/components/chart/guide.ts` and carries the rules, fields, and validated example.

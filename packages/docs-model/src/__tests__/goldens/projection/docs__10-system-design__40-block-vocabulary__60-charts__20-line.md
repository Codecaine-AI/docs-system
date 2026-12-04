A line chart (`chartType: "line"`) on a Charts block shows trends across an ordered x axis for 1 to 5 series. The x axis supports categories, numbers, or UTC ISO 8601 dates, and `null` values draw gaps. Read `docs_guidance` topic `chart-line` before writing one.

## Example

This date-based line chart tracks weekly save latency across two series, highlighting `p95` in accent.

**Chart: Save latency by week** (line, focal p95)

p95 save latency fell from 190 ms to 110 ms after the store rewrite.

| x | p50 | p95 |
| --- | --- | --- |
| 2026-10-05 | 42 | 180 |
| 2026-10-12 | 40 | 175 |
| 2026-10-19 | 41 | 190 |
| 2026-10-26 | 38 | 160 |
| 2026-11-02 | 35 | 120 |
| 2026-11-09 | 34 | 110 |

## When to Use

Select a line chart when x positions follow a meaningful sequence.

- **Best For**

  - Show how 1 to 5 series change over 4 to 12 ordered x values, such as weeks, dates, or versions.

- **Not For**

  - Unordered categories belong in a Bar Chart. Fewer than 4 x values belong in Structured table.

## Data Schema

When `chartType` is `line`, `ChartState.data` uses `LineData`. `chartState.check` checks that every `x[i]` matches `xType` (including real calendar dates for `date`) and that every `series[i].values` matches `x.length`.

**LineData** — packages/docs-model/src/components/chart/state.ts#LineData

```
xType: "category" | "number" | "date"  # Selects the x scale: even point spacing (`category`), linear numeric (`number`), or UTC time (`date`).
x: string[] | number[]  # Unique ordered x values. Numbers when `xType` is `number`, strings otherwise, with ISO 8601 dates oldest first for `date`.
series: { name: string; values: (number | null)[] }[]  # One to five series matching `x.length`. A `null` entry draws a gap in the line.
  name: string  # Unique series label used for end labels, the legend, and `focal`.
  values: (number | null)[]  # One numeric value or `null` gap per entry in `data.x`.
```

```json
{
  "xType": "date",
  "x": [
    "2026-10-05",
    "2026-10-12",
    "2026-10-19",
    "2026-10-26",
    "2026-11-02",
    "2026-11-09"
  ],
  "series": [
    {
      "name": "p50",
      "values": [
        42,
        40,
        41,
        38,
        35,
        34
      ]
    },
    {
      "name": "p95",
      "values": [
        180,
        175,
        190,
        160,
        120,
        110
      ]
    }
  ]
}
```

## Caps and Lint Rules

A non-blank line chart must have 4 to 12 x values and caps at 5 series. Seven rules check line charts.

**Line Chart lint rules**

| Rule ID | Policy | Limit |
| --- | --- | --- |
| `chart.cap` | Gate | At most 12 `x` values and 5 `series` |
| `chart.min` | Gate | At least 4 `x` values on a non-blank chart |
| `chart.text` | Gate | Non-empty `title` (60 UTF-16 units max) and non-empty `summary` |
| `chart.unique-id` | Gate | Unique `data.x` values (same UTC instant counts as duplicate for `date`) and unique `series.name` values |
| `chart.focal` | Gate | Must match a `series.name` in `data.series` |
| `chart.dates` | Gate | When `xType` is `date`, `data.x` must appear in oldest-to-newest UTC order |
| `judge.diagram-readable` | Advise | Flags braided lines or truncated end labels on the rendered PNG |

## How It Draws

`renderLine` in `line.ts` plots paths, point marks, and right-hand end labels.

- **Marks and Gaps**

  - Each series draws a rounded path (`1.75` stroke width, or `2.5` for the focal series drawn last on top) with radius-3 circles at defined points.

  - A `null` value breaks the path cleanly without bridging across the gap.

- **Axes and Dates**

  - The y scale starts at `y.min` when set (or lower if data falls below it) and does not force zero.

  - Date x values parse in UTC with `parseChartDate`, format by UTC tick alignment, and thin until neighbor labels clear an 8-unit gap.

- **Focal and End Labels**

  - A single series uses `ink` when it has no matching `focal`, and `accent` when `focal` matches its name. Multiple series use `series-1` to `series-5` with the focal series in `accent`.

  - Multi-series charts place bold series names in a right-hand column (up to 90 narrow or 150 wide units), spread at least 14 units apart vertically.

- **Legend**

  - Charts with 2 or more series add a legend below the plot. It renders interactive toggle buttons in the workbench, a static list in publish and PDF, or inline SVG swatches in PNGs.

## Agent Guidance

Agents read `docs_guidance` with topic `chart-line` on the Agent surface before writing this chart type. The compact topic text is assembled from `packages/docs-model/src/components/chart/guide.ts` and carries the rules, fields, and validated example.

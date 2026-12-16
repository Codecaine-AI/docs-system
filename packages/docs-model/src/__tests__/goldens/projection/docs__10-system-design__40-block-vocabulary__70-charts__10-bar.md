A bar chart (`chartType: "bar"`) on a Charts block compares one value per category in 1 or 2 series. Bars always anchor at zero, and `orientation` switches between vertical columns and horizontal rows. Read `docs_guidance` topic `chart-bar` before writing one.

## Example

This two-series bar chart compares package build times before and after caching, with the focal series highlighted in accent.

**Chart: Package build time before and after the cache** (bar, focal After cache)

The remote cache cut each package build by more than half.

| category | Before cache | After cache |
| --- | --- | --- |
| docs-model | 142 | 58 |
| docs-server | 96 | 41 |
| docs-mcp | 121 | 47 |
| docs-workbench | 188 | 73 |

## When to Use

Use bars to compare categories. Select the orientation that keeps the names readable. Horizontal bars with one series show every value.

- **Best For**

  - Compare up to 8 categories in 1 or 2 series when each category has one measured value.

- **Not For**

  - A trend over time or an ordered x axis belongs in a Line Chart. For lookup alone, use a Structured table.

## Data Schema

When `chartType` is `bar`, `ChartState.data` uses `BarData`. `chartState.check` checks that every `series[i].values` array has the same length as `categories`.

**BarData** — packages/docs-model/src/components/chart/state.ts#BarData

```
categories: string[]  # Ordered category labels for each bar group. Each name must be unique (`chart.unique-id`).
series: { name: string; values: number[] }[]  # One or two value series. Each series `values` array must match `categories.length`.
  name: string  # Unique series label used in the legend and multi-series `focal`.
  values: number[]  # Numeric value for each category in `categories` order.
orientation?: "vertical" | "horizontal"  # Layout direction. Defaults to `vertical`. Use `horizontal` for long category names.
```

```json
{
  "categories": [
    "docs-model",
    "docs-server",
    "docs-mcp",
    "docs-workbench"
  ],
  "series": [
    {
      "name": "Before cache",
      "values": [
        142,
        96,
        121,
        188
      ]
    },
    {
      "name": "After cache",
      "values": [
        58,
        41,
        47,
        73
      ]
    }
  ]
}
```

## Caps and Lint Rules

A bar chart caps at 8 categories and 2 series, with no `chart.min` minimum. Five rules check every bar chart.

**Bar Chart lint rules**

| Rule ID | Policy | Limit |
| --- | --- | --- |
| `chart.cap` | Gate | At most 8 `categories` and 2 `series` |
| `chart.text` | Gate | Non-empty `title` (60 UTF-16 units max), non-empty `summary`, and `y.min` unset |
| `chart.unique-id` | Gate | Unique names in `data.categories` and unique `name` values across `data.series` |
| `chart.focal` | Gate | A category in `data.categories` for 1 series, or a `series.name` for 2 or more series |
| `judge.diagram-readable` | Advise | Flags overlapping, clipped, or identically truncated bar labels on the rendered PNG |

## How It Draws

`renderBar` in `bar.ts` draws vertical or horizontal bars from the closed props.

- **Marks and Orientation**

  - Vertical mode targets a 72-unit bar group width (limiting inner padding to 0.8) over a 180-unit narrow or 220-unit wide plot height.

  - Horizontal mode gives category names up to 110 (narrow) or 180 (wide) units on the left and sizes row height to the series count.

- **Axes and Zero Baseline**

  - The linear value scale includes 0 with a 1.25-unit zero grid line. It passes D3 a target of 5 vertical ticks, or 4 narrow and 5 wide horizontal ticks.

  - Axis `unit` appears in the axis label while tick numbers stay plain.

- **Focal and Value Labels**

  - A 1-series chart paints non-focal bars in `ink` and the focal category in `accent`. A 2-series chart uses `series-1` and `series-2` with the focal series in `accent`.

  - Horizontal bars with one series show every value, including zero. Other bar charts label focal bars, keeping only the largest absolute focal value if vertical labels overlap.

- **Legend and Tooltips**

  - Charts with 2 or more series draw a legend below the plot. It renders interactive toggle buttons in the workbench, a plain list in static and PDF output, or inline SVG swatches in PNGs.

  - Every bar carries a native SVG `title` and workbench tooltip.

## Agent Guidance

Agents read `docs_guidance` with topic `chart-bar` on the Agent surface before writing this chart type. The compact topic text is assembled from `packages/docs-model/src/components/chart/guide.ts` and carries the rules, fields, and validated example.

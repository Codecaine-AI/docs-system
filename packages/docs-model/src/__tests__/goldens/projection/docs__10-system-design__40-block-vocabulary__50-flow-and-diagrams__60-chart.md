The chart component owns one block type, `chart`. It draws numbers or dates as a bar, line, scatter, heatmap, timeline, Gantt or quadrant chart from a small JSON spec in the block props. The `chartType` field picks the chart and the shape of `data`, and the block choice catalog lists each chart type as a subtype.

## Example

This bar chart gives the focal week the accent color and draws every other bar in the muted ink color.

**Chart: Weekly page saves** (bar, focal W6)

Saves rose to 412 in week 6, the week autosave shipped.

| category | saves |
| --- | --- |
| W1 | 210 |
| W2 | 240 |
| W3 | 225 |
| W4 | 265 |
| W5 | 280 |
| W6 | 412 |

## Chart Types

Each row is one subtype of the chart catalog entry, with the guide topic an agent reads before it writes that chart type.

**Chart types and caps**

| chartType | Best for | Not for | Cap | Guide topic |
| --- | --- | --- | --- | --- |
| bar | One value per category | A trend over time, which is a line | 8 categories, 2 series | chart-bar |
| line | A trend over an ordered x axis | Unordered categories | 4 to 12 x values, 5 series | chart-line |
| scatter | How two continuous values relate | Fewer than 5 points | 30 points, 3 labeled points | chart-scatter |
| heatmap | The standout cell in a grid | A diverging scale on unsigned data | 3 to 7 rows, 3 to 8 columns | chart-heatmap |
| timeline | Releases, milestones and incidents on dates | Tasks with a start and an end, which is a gantt | 15 events | chart-timeline |
| gantt | Tasks with start and end dates, grouped by phase | Dependency arrows and critical paths | 12 tasks | chart-gantt |
| quadrant | Two-axis priority, such as effort against value | Exact values, which a scatter shows | 12 items | chart-quadrant |

## State Schema

ChartState is one closed object in the block props. The schema accepts any of the 7 data shapes, then the state check matches `data` to `chartType`, so a finding names only that chart type's fields. The blank chart is an empty bar chart.

**ChartState** — packages/docs-model/src/components/chart/state.ts#ChartState

```
chartType: "bar" | "line" | "scatter" | "heatmap" | "timeline" | "gantt" | "quadrant"  # Picks the chart and the shape of `data`. It is the catalog subtypeField.
title: string  # The SVG title and the caption above the chart. 60 UTF-16 code units or fewer.
summary: string  # One sentence with the takeaway. It is the SVG description and shows under the title.
source?: string  # Where the numbers come from, shown under the chart.
focal?: string  # The one item that gets the accent color: a category or series name, or an item id.
x?: ChartAxis  # Axis `label`, `unit` and `min`.
y?: ChartAxis  # Axis `label`, `unit` and `min`. A bar chart always starts at 0.
data: BarData | LineData | ScatterData | HeatmapData | TimelineData | GanttData | QuadrantData  # The values. Its shape follows `chartType`.
```

```json
{
  "chartType": "bar",
  "title": "Weekly page saves",
  "summary": "Saves rose to 412 in week 6.",
  "focal": "W6",
  "data": {
    "categories": [
      "W5",
      "W6"
    ],
    "series": [
      {
        "name": "saves",
        "values": [
          280,
          412
        ]
      }
    ]
  }
}
```

## Doc Renderer

- One pure function, `renderChartSvg` in docs-model, draws the SVG with no DOM, so the workbench, static publish and the server PNG path share it.

- It draws two fixed layouts, 360 and 720 units wide, from the spec alone, and a container query on the block shows one.

- Every fill and stroke reads a `--docs-chart-*` token with its light value as the fallback.

- A spec that fails its checks draws the invalid-block placeholder with the first finding.

## Typed Actions

The chart family has no typed actions. An agent edits a chart with `updateBlock` in docs_apply_ops, which checks the new props with checkStateProps.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Engine | Policy | What It Checks |
| --- | --- | --- | --- |
| `chart.cap` | Rules | Gate | Keep each chart within its chart type cap, such as 8 bar categories |
| `chart.dates` | Rules | Gate | End gantt tasks after they start, keep today near them, and order line dates |
| `chart.focal` | Rules | Gate | Set a chart focal only to a category, series, heatmap row, or item id |
| `chart.min` | Rules | Gate | Meet each chart type minimum, such as 4 x values on a line chart |
| `chart.text` | Rules | Gate | Set a title of 60 characters or fewer, a summary, and no bar y.min |
| `chart.unique-id` | Rules | Gate | Give each chart category, x value, series, row, column, and item a unique name |
| `chart.threshold` | Rules | Advise | Keep each quadrant chart score off 0.5 so every item sits in one quadrant |

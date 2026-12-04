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

## Catalog Entry

The chart block is one entry in the Diagrams and Visuals group of `block-choice.ts`, after `sequence`. Its `subtypeField` is `chartType`, and each of its 7 subtypes names a guide topic. Canvas uses the same slot with `subtypeField` family, so docs_begin lists chart and its subtypes with no new renderer code.

```ts
{
  block: "chart",
  shape: "Numbers drawn as a bar, line, scatter, heatmap, timeline, Gantt or quadrant chart",
  useWhen: "Show a takeaway in numbers or dates, and set chartType to the chart that fits the data.",
  notFor: "Exact values a reader looks up (use structured-table) or boxes and wires (use canvas).",
  subtypeField: "chartType",
  subtypes: [
    {
      id: "bar",
      shape: "One value per category",
      useWhen: "Compare up to 8 categories in 1 or 2 series.",
      notFor: "A trend over time (use chartType line).",
      guideTopic: "chart-bar",
    },
    // line, scatter, heatmap, timeline, gantt and quadrant follow in the same form
  ],
}
```

## Chart Types

Each row is one subtype of the chart catalog entry. docs_guidance serves its guide topic, and an agent reads that topic before it writes the chart type. A chart over its cap fails `chart.cap`, so docs_check fails it.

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

## Typed Actions

The chart family has no typed actions. An agent edits a chart with `updateBlock` in docs_apply_ops, which checks the new props with checkStateProps.

## Doc Renderer

- One pure function, `renderChartSvg` in docs-model, draws the SVG with no DOM. The workbench, static publish and the server PNG path share it.

- It draws two fixed layouts, 360 and 720 units wide, from the spec alone. A container query shows the wide layout when the block is 540 pixels wide or more.

- Only the workbench makes a chart interactive. Each mark shows a tooltip, and each legend button hides or shows its series.

- Static publish, the static export site and PDF export draw the same SVG with no script. Each mark keeps a native title with its label and value.

- A blank chart draws an empty-state note. A spec that fails its checks draws the invalid-block placeholder with the first finding.

## Agent Renderer

The agent view starts with a bold title line that names the chart type and focal item. The summary and a markdown table of the data follow it. docs_search and the publish search index read this form, so a search for the chart title finds the page.

## Theme

Nine `--docs-chart-*` tokens set every chart color in the light and dark themes. The SVG reads each token with its light value as the fallback, so a static export with no theme CSS keeps the light colors.

**Chart color tokens**

| Token | Light | Dark | Styles |
| --- | --- | --- | --- |
| `--docs-chart-ink` | #64748b | #8b949e | Marks that are not focal, and the one-series bar and line |
| `--docs-chart-muted` | #475569 | #a3acb6 | Tick labels, axis labels, category names and the summary |
| `--docs-chart-rule` | #e2e8f0 | #30363d | Grid lines, quadrant thresholds and the empty-state border |
| `--docs-chart-accent` | #d9572b | #f0794f | The focal mark, its value label and the gantt today line |
| `--docs-chart-series-1` | #3b6fb6 | #79a8e8 | The first series in a chart with more than one series |
| `--docs-chart-series-2` | #8a6d3b | #c9a66b | The second series |
| `--docs-chart-series-3` | #3f8f6b | #6fc79b | The third series |
| `--docs-chart-series-4` | #8b5fbf | #b591e6 | The fourth series |
| `--docs-chart-series-5` | #b04a7a | #e08ab4 | The fifth series. A sixth series starts again at series-1 |

A theme folder sets these tokens in `components/chart.json`, with the keys ink, mutedFg, rule, accent and series1 to series5. The server PNG resolves each token to its light value.

## Write Feedback

A write that touches a chart returns the feedback envelope with ok, hash and issues. The reply also holds a PNG of each touched chart as an image item. The outline shows the steps the server runs.

```process-outline
Chart Write Feedback
     -> Check the Shape
          -> checkStateProps runs the TypeBox schema for the chartType
          -> A bad shape refuses the write, and nothing saves
     -> Run the Chart Lints
          -> Each broken cap, minimum, text, id, focal or date rule adds one issue
          -> Each issue names the check, the block and the field path
     -> Render the PNG
          > A render over the 2 s budget fails open. The reply has no PNG, and the write stands.
          -> RenderRegistry calls the chart renderer for each touched chart
          -> The renderer draws the 720 unit SVG in light tokens, and resvg rasterizes it
          -> An empty or invalid chart draws no PNG, and its issues explain why
     -> Run the Judge
          -> judge.diagram-readable, version 2, reads the chart PNG in the same write
          -> The check advises, so its finding never blocks the write
```

The Lints and Checks table at the end of this page lists the 7 chart rules. Writing Lints and Checks gives an example problem for each rule.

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
| `judge.diagram-readable` | Judge | Advise | Flags overlapping labels, clipped text, or illegible layout on rendered PNG |

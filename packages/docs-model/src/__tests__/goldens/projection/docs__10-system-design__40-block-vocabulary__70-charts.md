The chart component owns one block type, `chart`, and sits in its own Charts section of the Block vocabulary. It draws numbers or dates as a bar, line, scatter, heatmap, timeline, Gantt, or quadrant chart from a closed JSON object in the block props. The `chartType` field picks the chart and the shape of `data`, and each chart type has its own reference page below.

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

Each row names one subtype of the chart catalog entry, its data limits, its `docs_guidance` topic, and its reference page. A chart over its cap fails `chart.cap`, and a non-blank chart under its minimum fails `chart.min`.

**Chart types and child pages**

| chartType | Best for | Limits | Guide topic | Page |
| --- | --- | --- | --- | --- |
| `bar` | One value per category | Cap 8 categories, 2 series | `chart-bar` | [Bar Chart](#/10-system-design/40-block-vocabulary/70-charts/10-bar) |
| `line` | A trend over an ordered x axis | 4 to 12 x values, cap 5 series | `chart-line` | [Line Chart](#/10-system-design/40-block-vocabulary/70-charts/20-line) |
| `scatter` | How two continuous values relate | 5 to 30 points, cap 3 labels | `chart-scatter` | [Scatter Chart](#/10-system-design/40-block-vocabulary/70-charts/30-scatter) |
| `heatmap` | The standout cell in a grid | 3 to 7 rows, 3 to 8 columns | `chart-heatmap` | [Heatmap](#/10-system-design/40-block-vocabulary/70-charts/40-heatmap) |
| `timeline` | Releases, milestones, and incidents on dates | Cap 15 events | `chart-timeline` | [Timeline Chart](#/10-system-design/40-block-vocabulary/70-charts/50-timeline) |
| `gantt` | Tasks with start and end dates, grouped by phase | Cap 12 tasks | `chart-gantt` | [Gantt Chart](#/10-system-design/40-block-vocabulary/70-charts/60-gantt) |
| `quadrant` | Two-axis priority, such as effort against value | Cap 12 items | `chart-quadrant` | [Quadrant Chart](#/10-system-design/40-block-vocabulary/70-charts/70-quadrant) |

## Catalog Entry

The chart block is one entry in the Diagrams and Visuals group of `block-choice.ts`, after `sequence`. Its `subtypeField` is `chartType`, and each of its 7 subtypes names a `docs_guidance` topic. Canvas uses the same slot with `subtypeField` set to `family`, so `docs_begin` lists chart and its subtypes with no new renderer code.

```ts
{
  block: "chart",
  shape: "Numbers drawn as a bar, line, scatter, heatmap, timeline, Gantt or quadrant chart",
  useWhen: "Show a takeaway in numbers or dates, and set chartType to the chart that fits the data.",
  notFor: "Lookup alone (use structured-table) or boxes and wires (use canvas).",
  subtypeField: "chartType",
  subtypes: [
    {
      id: "bar",
      shape: "One value per category",
      useWhen: "Compare up to 8 categories in 1 or 2 series. " +
        "To compare categories and look up exact counts, use horizontal bars with one series.",
      notFor: "A trend over time (use chartType line).",
      guideTopic: "chart-bar",
    },
    // line, scatter, heatmap, timeline, gantt and quadrant follow in the same form
  ],
}
```

## State Schema

`ChartState` is one closed object in the block props. The outer schema accepts any of the 7 data variants, and `chartState.check` matches `data` to `chartType` plus cross-field length and calendar-date checks. The schema-derived blank chart is an empty bar chart.

**ChartState** — packages/docs-model/src/components/chart/state.ts#ChartState

```
chartType: "bar" | "line" | "scatter" | "heatmap" | "timeline" | "gantt" | "quadrant"  # Picks the chart and the shape of `data`. It is the catalog subtypeField.
title: string  # The SVG title and the caption above the chart. 60 UTF-16 code units or fewer.
summary: string  # One sentence with the takeaway. It is the SVG description and shows under the title.
source?: string  # Where the numbers come from, shown under the chart.
focal?: string  # The one item that gets the accent color: a category or series name, a heatmap row, or an item id.
x?: ChartAxis  # Optional axis `label`, `unit`, and `min`.
y?: ChartAxis  # Optional axis `label`, `unit`, and `min`. Leave `y.min` unset on a bar chart.
data: BarData | LineData | ScatterData | HeatmapData | TimelineData | GanttData | QuadrantData  # The values. Its closed shape follows `chartType`.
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

The chart family has no typed actions (`actions: []`). An agent inserts a chart with `docs_insert` and edits it with `updateBlock` in `docs_apply_ops`, which checks the new props with `checkStateProps`.

## Doc Renderer

One pure SVG renderer drives every surface, and only the workbench adds live controls.

- One pure function, `renderChartSvg` in `render.ts`, draws the SVG with no DOM. The workbench, static publish, static export, PDF export, and server PNG path share it.

- It draws two fixed layouts, 360 (`narrow`) and 720 (`wide`) units wide, using a fixed Inter character-advance table. A container query switches to the wide layout at `540px`, and the block occupies the wide left page lane.

- Only the workbench sets `interactiveCharts` to true, adding focusable marks and hover or focus tooltips dismissed with `Escape`. Multi-series bar and line legends toggle series visibility while keeping at least one series visible.

- Static publish, static export, and PDF export draw static markup with no scripts, no tooltips, and a plain legend list. Each mark keeps its native SVG `title` with its label and value.

- A blank chart draws an empty-state note. Invalid props draw the invalid-block placeholder with the first schema or shape finding.

## Agent Renderer

`projectChart` in `agent-view.ts` starts with a bold title line that names the chart type and focal item. The summary and a markdown table of the data follow it. `docs_search` and the static publish search index read this form, so a search for the chart title finds the page.

## Theme

Nine `--docs-chart-*` tokens set the plot mark, axis, rule, and series colors in the light and dark themes. Heatmap and quadrant label halos read `--docs-page`, while titles and tooltip labels read `--docs-ink`, base text reads `--docs-text`, and tooltip backgrounds read `--docs-panel`. Tooltips also read `--docs-chart-rule` for their border and `--docs-chart-muted` for their value text. Each token carries its light value as fallback, so a static export without theme CSS keeps the light colors.

**Chart color tokens**

| Token | Light | Dark | Styles |
| --- | --- | --- | --- |
| `--docs-chart-ink` | #64748b | #8b949e | Non-focal marks outside multi-series charts (unhighlighted series in multi-series bar and line charts use series colors) |
| `--docs-chart-muted` | #475569 | #a3acb6 | Tick labels, axis labels, category names, summary, and tooltip values |
| `--docs-chart-rule` | #e2e8f0 | #30363d | Grid lines, quadrant thresholds, tooltip border, and empty-state border |
| `--docs-chart-accent` | #d9572b | #f0794f | The focal mark, its value label, and the gantt today line |
| `--docs-chart-series-1` | #3b6fb6 | #79a8e8 | The first series in a chart with more than one series |
| `--docs-chart-series-2` | #8a6d3b | #c9a66b | The second series |
| `--docs-chart-series-3` | #3f8f6b | #6fc79b | The third series |
| `--docs-chart-series-4` | #8b5fbf | #b591e6 | The fourth series |
| `--docs-chart-series-5` | #b04a7a | #e08ab4 | The fifth series. A sixth series starts again at series-1 |

A theme folder sets these tokens in `components/chart.json`, with the keys `ink`, `mutedFg`, `rule`, `accent`, and `series1` to `series5` registered in `chart.ts`. The server PNG resolves each paint variable to its light value on a `#fdfdfd` page background.

In the Style Rail, the **Chart** pane (`blocks.chart`) sits under **Diagrams**. It exposes **Layout** controls for `blockLayout.chart.width` and `blockLayout.chart.justify`, color pickers for all nine chart tokens, and a reset button when overrides are active.

## Write Feedback

A saved write that touches a chart returns `ok` and `hash`, and includes `issues` only when the write has blocking issues. When the chart is valid, non-empty, and renders within budget, the reply also attaches a PNG image item.

```process-outline
Chart Write Feedback
     -> Check the Shape
          -> checkStateProps runs the chartType TypeBox schema and cross-field shape checks
          -> A bad shape refuses the write, and nothing saves
     -> Run the Chart Lints
          -> Six error rules check caps, minimums, text, unique ids, focal, and dates, and report blocking issues in write replies
          -> chart.threshold warns on quadrant 0.5 scores in docs_check advisory, and each issue names the check, block, and failing fields
     -> Render the PNG
          > A render over the 2 s budget fails open. The reply has no PNG, and the write stands.
          -> RenderRegistry calls the chart renderer for each touched valid, non-empty chart
          -> chartRasterSvg draws the 720-unit wide SVG with legend in light tokens, and resvg rasterizes it up to 1568 px and 3 MB
          -> A valid empty chart draws no PNG and saves with no issues when its lints pass
          -> A chart that fails the schema or a shape check is refused with issues and draws no PNG
     -> Run the Judge
          -> When a Judge is configured and a PNG is available, judge.diagram-readable (version 2) reads the chart image
          -> Write envelopes include only blocking issues, so this advisory check never blocks a write or appears in write issues
          -> docs_check exposes judge.diagram-readable findings in its advisory array
```

The Lints and Checks table at the end of this page lists the 7 chart rules and the visual Judge check. Writing Lints and Checks gives an example problem for each check.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Engine | Policy | What It Checks |
| --- | --- | --- | --- |
| `chart.cap` | Rules | Gate | Keep each chart within its chart type cap, such as 8 bar categories |
| `chart.dates` | Rules | Gate | End gantt tasks on or after start, keep today near, and order line dates |
| `chart.focal` | Rules | Gate | Set a chart focal only to a category, series, heatmap row, or item id |
| `chart.min` | Rules | Gate | Meet each chart type minimum, such as 4 x values on a line chart |
| `chart.text` | Rules | Gate | Set a title within 60 UTF-16 code units, a summary, and no bar y.min |
| `chart.unique-id` | Rules | Gate | Give each chart category, x value, series, row, column, and item a unique name |
| `chart.threshold` | Rules | Advise | Keep each quadrant chart score off 0.5 so every item sits in one quadrant |
| `judge.diagram-readable` | Judge | Advise | Flags overlapping labels, clipped text, or illegible layout on rendered PNG |

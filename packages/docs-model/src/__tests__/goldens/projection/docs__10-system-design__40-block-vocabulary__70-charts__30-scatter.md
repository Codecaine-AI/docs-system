A scatter chart (`chartType: "scatter"`) on a Charts block plots two continuous numeric measures across 5 to 30 points. At most 3 points carry inline labels so outliers stand out without clutter. Read `docs_guidance` topic `chart-scatter` before writing one.

## Example

This scatter chart plots page size against first paint and calls out the one outlier with `focal` and an inline label.

**Chart: Page size against first paint** (scatter, focal api)

First paint grows with page size, and the API page is the outlier.

| id | x | y | label |
| --- | --- | --- | --- |
| home | 120 | 310 |  |
| guide | 180 | 360 |  |
| search | 210 | 420 |  |
| tree | 260 | 470 |  |
| style | 300 | 520 |  |
| api | 240 | 910 | API reference |

## When to Use

Select a scatter chart when both axes measure continuous numbers.

- **Best For**

  - Plot 5 to 30 items by two numeric measures, and label at most 3 points that the summary names.

- **Not For**

  - Fewer than 5 points belong in a short list. Use a Structured table only when each point compares the same fields and no short list or other typed block fits.

  - Qualitative 0-to-1 priority scores belong in a Quadrant Chart.

## Data Schema

When `chartType` is `scatter`, `ChartState.data` uses `ScatterData`. Name both measures in `x.label` and `y.label` so readers can interpret the axes.

**ScatterData** — packages/docs-model/src/components/chart/state.ts#ScatterData

```
points: { id: string; x: number; y: number; label?: string }[]  # Plotted observations. Each point must have a non-empty unique `id`.
  id: string  # Unique non-empty identifier used by `focal` and tooltips.
  x: number  # Horizontal numeric value.
  y: number  # Vertical numeric value.
  label?: string  # Optional inline label, limited to 3 labeled points per chart.
```

```json
{
  "points": [
    {
      "id": "home",
      "x": 120,
      "y": 310
    },
    {
      "id": "guide",
      "x": 180,
      "y": 360
    },
    {
      "id": "search",
      "x": 210,
      "y": 420
    },
    {
      "id": "tree",
      "x": 260,
      "y": 470
    },
    {
      "id": "style",
      "x": 300,
      "y": 520
    },
    {
      "id": "api",
      "x": 240,
      "y": 910,
      "label": "API reference"
    }
  ]
}
```

## Caps and Lint Rules

A non-blank scatter chart must have 5 to 30 points and caps inline labels at 3. Six rules check scatter charts.

**Scatter Chart lint rules**

| Rule ID | Policy | Limit |
| --- | --- | --- |
| `chart.cap` | Gate | At most 30 `points` and at most 3 points with a non-empty `label` |
| `chart.min` | Gate | At least 5 `points` on a non-blank chart |
| `chart.text` | Gate | Non-empty `title` (60 UTF-16 units max) and non-empty `summary` |
| `chart.unique-id` | Gate | Unique `id` across `data.points` |
| `chart.focal` | Gate | Must match a point `id` in `data.points` |
| `judge.diagram-readable` | Advise | Flags overlapping point labels or clipped text on the rendered PNG |

## How It Draws

`renderScatter` in `scatter.ts` plots points on two linear axes with automatic collision-aware label placement.

- **Marks and Focal**

  - Regular points draw as radius-4 circles in `ink` at 0.75 opacity. The focal point draws last on top as a radius-5 circle in `accent` at full opacity.

  - Scatter charts draw no legend.

- **Axes and Grid**

  - Both axes use nice linear scales (plot height 220 narrow or 300 wide) with horizontal and vertical grid lines.

  - When `x.min` or `y.min` is set, that axis starts at the lower of the configured minimum and the smallest data value. Otherwise neither axis forces zero, and x ticks thin until labels clear an 8-unit gap.

- **Point Labels and Leaders**

  - Only points with `label` draw inline text (truncated at 120 narrow or 200 wide units), placing the focal label first in bold `accent`.

  - Placement checks 8 directions across 4 distance rings inside the plot. Outer rings add a muted leader line, and crowded labels fall back to tooltips and native `title`.

## Agent Guidance

Agents read `docs_guidance` with topic `chart-scatter` on the Agent surface before writing this chart type. The compact topic text is assembled from `packages/docs-model/src/components/chart/guide.ts` and carries the rules, fields, and validated example.

A quadrant chart (`chartType: "quadrant"`) on a Charts block sorts up to 12 items into four quadrants with two 0-to-1 scores. Threshold lines split the square plot at `0.5`, and `chart.threshold` warns on split-line scores. Read `docs_guidance` topic `chart-quadrant` before writing one.

## Example

This quadrant chart scores backlog work by effort and value, highlighting `Offline drafts` in the high-value, low-effort quadrant.

**Chart: Backlog by effort and value** (quadrant, focal offline)

Offline drafts is the one high-value item with low effort.

| id | name | x | y |
| --- | --- | --- | --- |
| offline | Offline drafts | 0.3 | 0.85 |
| sso | SSO | 0.8 | 0.75 |
| themes | More themes | 0.2 | 0.25 |
| export | DOCX export | 0.7 | 0.3 |

## When to Use

Select a quadrant chart for two-axis prioritization where relative quadrant placement is the takeaway.

- **Best For**

  - Sort up to 12 items into four quadrants by two normalized 0 to 1 scores, such as effort against value.

- **Not For**

  - Exact numeric measurements with units belong in a Scatter Chart.

## Data Schema

When `chartType` is `quadrant`, `ChartState.data` uses `QuadrantData`. The schema enforces `0 <= x <= 1` and `0 <= y <= 1` on every item.

**QuadrantData** — packages/docs-model/src/components/chart/state.ts#QuadrantData

```
xAxis: [string, string]  # Low and high labels for the horizontal axis, drawn at the bottom-left and bottom-right corners.
yAxis: [string, string]  # Low and high labels for the vertical axis, drawn at the bottom and top of the left edge.
items: { id: string; name: string; x: number; y: number }[]  # Scored items plotted inside the square grid.
  id: string  # Unique non-empty identifier used by `focal`.
  name: string  # Item label drawn beside its dot.
  x: number  # Normalized horizontal score from 0 to 1. Keep off `0.5`.
  y: number  # Normalized vertical score from 0 to 1. Keep off `0.5`.
```

```json
{
  "xAxis": [
    "Low effort",
    "High effort"
  ],
  "yAxis": [
    "Low value",
    "High value"
  ],
  "items": [
    {
      "id": "offline",
      "name": "Offline drafts",
      "x": 0.3,
      "y": 0.85
    },
    {
      "id": "sso",
      "name": "SSO",
      "x": 0.8,
      "y": 0.75
    },
    {
      "id": "themes",
      "name": "More themes",
      "x": 0.2,
      "y": 0.25
    },
    {
      "id": "export",
      "name": "DOCX export",
      "x": 0.7,
      "y": 0.3
    }
  ]
}
```

## Caps and Lint Rules

A quadrant chart caps at 12 items, with no `chart.min` minimum. Six rules check quadrant charts.

**Quadrant Chart lint rules**

| Rule ID | Policy | Limit |
| --- | --- | --- |
| `chart.cap` | Gate | At most 12 `items` |
| `chart.text` | Gate | Non-empty `title` (60 UTF-16 units max) and non-empty `summary` |
| `chart.unique-id` | Gate | Unique `id` across `data.items` |
| `chart.focal` | Gate | Must match an item `id` in `data.items` |
| `chart.threshold` | Advise | Warns when an item has `x === 0.5` or `y === 0.5`, placing it on a quadrant divider |
| `judge.diagram-readable` | Advise | Flags dense blobs where labels drop or truncate on the rendered PNG |

## How It Draws

`renderQuadrant` in `quadrant.ts` draws a centered square plot split at 0.5 with haloed item labels.

- **Square Plot and Thresholds**

  - Draws a bordered square plot (up to 280 narrow or 400 wide units per side) spanning `[0, 1]` on both axes.

  - Two `1.25`-unit `rule` lines split the plot at `x = 0.5` and `y = 0.5`.

- **Axis End Labels**

  - `xAxis` low and high labels align to the left and right edges under the plot, each capped at half the plot width.

  - `yAxis` low and high labels right-align along the left edge (up to 72 narrow or 120 wide units).

- **Marks and Focal**

  - Each item plots as a radius-5 circle in `ink`, or `accent` for the `focal` item.

  - Quadrant charts draw no legend.

- **Item Labels**

  - Labels draw in bold `accent` for the focal item and `muted` for others, placing the focal item first.

  - Placement tries 8 sides inside the plot and shortens labels to 75%, 50%, or 33% width when crowded.

  - The focal item gets a second pass that can cover other dots. When no box fits inside the plot, any item (including the focal item) drops its inline label and keeps only its native SVG `title`.

  - A 3-unit `--docs-page` halo keeps placed labels readable over dots and threshold lines.

## Agent Guidance

Agents read `docs_guidance` with topic `chart-quadrant` on the Agent surface before writing this chart type. The compact topic text is assembled from `packages/docs-model/src/components/chart/guide.ts` and carries the rules, fields, and validated example.

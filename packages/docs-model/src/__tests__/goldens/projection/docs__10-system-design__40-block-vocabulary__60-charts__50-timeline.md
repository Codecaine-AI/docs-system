A timeline chart (`chartType: "timeline"`) on a Charts block places up to 15 dated events along one UTC time axis. Events sort chronologically on render, and labels stack into lanes to avoid overlap. Read `docs_guidance` topic `chart-timeline` before writing one.

## Example

This timeline plots a release train, drawing major releases as diamonds and highlighting `2.0` in accent.

**Chart: Docs System release train** (timeline, focal v2-0)

Version 2.0 shipped on 1 December, two weeks after its release candidate.

| id | date | label | milestone |
| --- | --- | --- | --- |
| v1-8 | 2026-09-15 | 1.8 | yes |
| freeze | 2026-10-20 | Feature freeze |  |
| v1-9 | 2026-10-27 | 1.9 | yes |
| rc | 2026-11-17 | 2.0 release candidate |  |
| v2-0 | 2026-12-01 | 2.0 | yes |

## When to Use

Select a timeline chart for point-in-time events rather than multi-day durations.

- **Best For**

  - Place up to 15 dated events, releases, milestones, or incidents on one horizontal time axis.

- **Not For**

  - Tasks with both start and end dates belong in a Gantt Chart.

## Data Schema

When `chartType` is `timeline`, `ChartState.data` uses `TimelineData`. `chartState.check` checks that every `event.date` is a real ISO 8601 calendar date or UTC date-time.

**TimelineData** — packages/docs-model/src/components/chart/state.ts#TimelineData

```
events: { id: string; date: string; label: string; milestone?: boolean }[]  # Dated events plotted on the axis. Events can appear in any order in props and sort by UTC timestamp on render.
  id: string  # Unique non-empty event identifier used by `focal`.
  date: string  # ISO 8601 date or date-time (such as `2026-12-01` or `2026-12-01T09:30:00Z`).
  label: string  # Short event text placed above its stem.
  milestone?: boolean  # When `true`, draws a diamond mark instead of a circle.
```

```json
{
  "events": [
    {
      "id": "v1-8",
      "date": "2026-09-15",
      "label": "1.8",
      "milestone": true
    },
    {
      "id": "freeze",
      "date": "2026-10-20",
      "label": "Feature freeze"
    },
    {
      "id": "v1-9",
      "date": "2026-10-27",
      "label": "1.9",
      "milestone": true
    },
    {
      "id": "rc",
      "date": "2026-11-17",
      "label": "2.0 release candidate"
    },
    {
      "id": "v2-0",
      "date": "2026-12-01",
      "label": "2.0",
      "milestone": true
    }
  ]
}
```

## Caps and Lint Rules

A timeline chart caps at 15 events, with no `chart.min` minimum. Five rules check timeline charts.

**Timeline Chart lint rules**

| Rule ID | Policy | Limit |
| --- | --- | --- |
| `chart.cap` | Gate | At most 15 `events` |
| `chart.text` | Gate | Non-empty `title` (60 UTF-16 units max) and non-empty `summary` |
| `chart.unique-id` | Gate | Unique `id` across `data.events` |
| `chart.focal` | Gate | Must match an event `id` in `data.events` |
| `judge.diagram-readable` | Advise | Flags crowded event labels or unreadable stems on the rendered PNG |

## How It Draws

`renderTimeline` in `timeline.ts` lays out marks along a UTC axis with stacked label lanes above it.

- **Axis and Dates**

  - Events parse in UTC with `parseChartDate` (naive date-times are treated as UTC) and sort earliest first onto `scaleUtc`.

  - For spans over 120 days, UTC midnight ticks show the year on Jan 1 and the month on other month starts. One of those month ticks adds the year only when it is the first tick.

  - Other UTC midnight ticks show month and day. Intraday ticks show month, day, and `HH:MM`, adding seconds when seconds or milliseconds are nonzero and milliseconds when nonzero.

  - Ticks thin until neighbor labels clear an 8-unit gap.

- **Marks and Focal**

  - Standard events draw as radius-4.5 circles on the axis, and `milestone: true` events draw as diamonds (`symbolDiamond2`).

  - Non-focal marks use `ink`, and the `focal` event uses `accent` on its mark and bold label. Timelines draw no legend.

- **Stems and Label Lanes**

  - Vertical stems (`ink` at 0.45 opacity) connect each mark upward to its label.

  - Labels pack into stacked 16-unit lanes so boxes clear each other by 8 units and avoid crossing other stems whenever a clean lane exists.

## Agent Guidance

Agents read `docs_guidance` with topic `chart-timeline` on the Agent surface before writing this chart type. The compact topic text is assembled from `packages/docs-model/src/components/chart/guide.ts` and carries the rules, fields, and validated example.

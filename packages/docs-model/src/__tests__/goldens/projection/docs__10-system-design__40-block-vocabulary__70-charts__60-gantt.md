A Gantt chart (`chartType: "gantt"`) on a Charts block shows up to 12 tasks as horizontal bars between ISO 8601 start and end dates. Optional `phase` names group tasks under bold headers, and optional `today` draws a dashed marker line. Read `docs_guidance` topic `chart-gantt` before writing one.

## Example

This Gantt chart groups five migration tasks into three phases, marks `today`, and highlights `backfill` as the focal task.

**Chart: Store migration plan** (gantt, focal backfill)

The backfill is the long pole, and cutover starts on 14 December.

| id | task | phase | start | end |
| --- | --- | --- | --- | --- |
| schema | New schema | Prepare | 2026-11-02 | 2026-11-13 |
| dual-write | Dual write | Prepare | 2026-11-16 | 2026-11-27 |
| backfill | Backfill | Migrate | 2026-11-23 | 2026-12-11 |
| verify | Verify counts | Migrate | 2026-12-07 | 2026-12-11 |
| cutover | Cutover | Switch | 2026-12-14 | 2026-12-16 |

## When to Use

Select a Gantt chart to compare task durations and overlap across phases.

- **Best For**

  - Show up to 12 tasks with start and end dates, grouped by optional phase.

- **Not For**

  - Dependency arrows and critical paths belong in Canvas with family `flow`. Single-date milestones belong in a Timeline Chart.

## Data Schema

When `chartType` is `gantt`, `ChartState.data` uses `GanttData`. `chartState.check` checks that `start`, `end`, and optional `today` are real ISO 8601 calendar dates.

**GanttData** — packages/docs-model/src/components/chart/state.ts#GanttData

```
tasks: { id: string; task: string; phase?: string; start: string; end: string }[]  # Ordered task bars. Tasks with the same `phase` group together in order of each phase's first task.
  id: string  # Unique non-empty task identifier used by `focal`.
  task: string  # Task label shown on the left.
  phase?: string  # Optional phase header name that groups matching tasks.
  start: string  # ISO 8601 start date or date-time.
  end: string  # ISO 8601 end date or date-time, on or after `start`.
today?: string  # Optional ISO 8601 date that draws a dashed accent marker line across the chart.
```

```json
{
  "today": "2026-12-04",
  "tasks": [
    {
      "id": "schema",
      "task": "New schema",
      "phase": "Prepare",
      "start": "2026-11-02",
      "end": "2026-11-13"
    },
    {
      "id": "dual-write",
      "task": "Dual write",
      "phase": "Prepare",
      "start": "2026-11-16",
      "end": "2026-11-27"
    },
    {
      "id": "backfill",
      "task": "Backfill",
      "phase": "Migrate",
      "start": "2026-11-23",
      "end": "2026-12-11"
    },
    {
      "id": "verify",
      "task": "Verify counts",
      "phase": "Migrate",
      "start": "2026-12-07",
      "end": "2026-12-11"
    },
    {
      "id": "cutover",
      "task": "Cutover",
      "phase": "Switch",
      "start": "2026-12-14",
      "end": "2026-12-16"
    }
  ]
}
```

## Caps and Lint Rules

A Gantt chart caps at 12 tasks, with no `chart.min` minimum. Six rules check Gantt charts.

**Gantt Chart lint rules**

| Rule ID | Policy | Limit |
| --- | --- | --- |
| `chart.cap` | Gate | At most 12 `tasks` |
| `chart.text` | Gate | Non-empty `title` (60 UTF-16 units max) and non-empty `summary` |
| `chart.unique-id` | Gate | Unique `id` across `data.tasks` |
| `chart.focal` | Gate | Must match a task `id` in `data.tasks` |
| `chart.dates` | Gate | Each `end` must be on or after `start`, and `today` cannot lie further outside the task span than the span itself |
| `judge.diagram-readable` | Advise | Flags clipped or identically truncated task names on the rendered PNG |

## How It Draws

`renderGantt` in `gantt.ts` draws phase-grouped task bars across a UTC date axis.

- **Rows and Phases**

  - Tasks group by `phase` in order of each phase's first appearance while keeping input order inside each phase.

  - Named phases draw a bold header row with task labels indented by 8 units (row height 22 narrow or 24 wide, label column up to 110 narrow or 180 wide). Unphased tasks draw without a header.

- **Bars and Focal**

  - Each task draws a rounded horizontal bar (`height: 12`, `rx: 2`, minimum width 2 units for same-day tasks) over vertical grid lines and UTC date ticks.

  - Non-focal bars use `ink`, and the `focal` task uses `accent` and bolds its task label. Gantt charts draw no legend.

- **Today Marker and Dates**

  - All dates parse in UTC with `parseChartDate`.

  - When `data.today` is set, the time scale includes it and draws a dashed vertical `accent` line (`stroke-dasharray: 4 3`) topped with a `Today` label.

## Agent Guidance

Agents read `docs_guidance` with topic `chart-gantt` on the Agent surface before writing this chart type. The compact topic text is assembled from `packages/docs-model/src/components/chart/guide.ts` and carries the rules, fields, and validated example.

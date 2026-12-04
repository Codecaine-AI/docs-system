"use client";

import { Type } from "@sinclair/typebox";
import type { Static, TObject, TSchema } from "@sinclair/typebox";
import { TypeCompiler } from "@sinclair/typebox/compiler";
import type { DocValidationIssue } from "../../doc-schema";
import { schemaIssues } from "../define";
import type { BlockStateDefinition } from "../types";

/**
 * ChartState: one closed object in the block props. `chartType` picks the
 * shape of `data`. The block schema accepts any of the 7 data shapes, so the
 * state's own checks match `data` against the shape for `chartType` and name
 * only that chart type's fields.
 *
 * Order matters: `bar` comes first in the chartType union and BarData first
 * in the data union, so the schema-derived blank chart is an empty bar chart.
 */

export const CHART_TYPES = ["bar", "line", "scatter", "heatmap", "timeline", "gantt", "quadrant"] as const;
export type ChartType = (typeof CHART_TYPES)[number];

/** A calendar date or date-time in ISO 8601 form, such as 2026-12-04 or 2026-12-04T09:30:00Z. */
const IsoDate = Type.String({
  pattern: "^\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}(:\\d{2}(\\.\\d+)?)?(Z|[+-]\\d{2}:\\d{2})?)?$",
});

const Id = Type.String({ minLength: 1 });

const closed = { additionalProperties: false } as const;

export const ChartAxisSchema = Type.Object(
  {
    label: Type.Optional(Type.String()),
    unit: Type.Optional(Type.String()),
    min: Type.Optional(Type.Number()),
  },
  closed,
);

const NumberSeries = Type.Object({ name: Type.String(), values: Type.Array(Type.Number()) }, closed);
const GappedSeries = Type.Object(
  { name: Type.String(), values: Type.Array(Type.Union([Type.Number(), Type.Null()])) },
  closed,
);

export const BarDataSchema = Type.Object(
  {
    categories: Type.Array(Type.String()),
    series: Type.Array(NumberSeries),
    orientation: Type.Optional(Type.Union([Type.Literal("vertical"), Type.Literal("horizontal")])),
  },
  closed,
);

export const LineDataSchema = Type.Object(
  {
    xType: Type.Union([Type.Literal("category"), Type.Literal("number"), Type.Literal("date")]),
    x: Type.Union([Type.Array(Type.String()), Type.Array(Type.Number())]),
    series: Type.Array(GappedSeries),
  },
  closed,
);

export const ScatterDataSchema = Type.Object(
  {
    points: Type.Array(
      Type.Object(
        { id: Id, x: Type.Number(), y: Type.Number(), label: Type.Optional(Type.String()) },
        closed,
      ),
    ),
  },
  closed,
);

export const HeatmapDataSchema = Type.Object(
  {
    rows: Type.Array(Type.String()),
    cols: Type.Array(Type.String()),
    values: Type.Array(Type.Array(Type.Union([Type.Number({ minimum: 0 }), Type.Null()]))),
  },
  closed,
);

export const TimelineDataSchema = Type.Object(
  {
    events: Type.Array(
      Type.Object(
        { id: Id, date: IsoDate, label: Type.String(), milestone: Type.Optional(Type.Boolean()) },
        closed,
      ),
    ),
  },
  closed,
);

export const GanttDataSchema = Type.Object(
  {
    tasks: Type.Array(
      Type.Object(
        { id: Id, task: Type.String(), phase: Type.Optional(Type.String()), start: IsoDate, end: IsoDate },
        closed,
      ),
    ),
    today: Type.Optional(IsoDate),
  },
  closed,
);

const UnitScore = Type.Number({ minimum: 0, maximum: 1 });

export const QuadrantDataSchema = Type.Object(
  {
    xAxis: Type.Tuple([Type.String(), Type.String()]),
    yAxis: Type.Tuple([Type.String(), Type.String()]),
    items: Type.Array(Type.Object({ id: Id, name: Type.String(), x: UnitScore, y: UnitScore }, closed)),
  },
  closed,
);

export const CHART_DATA_SCHEMAS = {
  bar: BarDataSchema,
  line: LineDataSchema,
  scatter: ScatterDataSchema,
  heatmap: HeatmapDataSchema,
  timeline: TimelineDataSchema,
  gantt: GanttDataSchema,
  quadrant: QuadrantDataSchema,
} as const satisfies Record<ChartType, TObject>;

export type BarData = Static<typeof BarDataSchema>;
export type LineData = Static<typeof LineDataSchema>;
export type ScatterData = Static<typeof ScatterDataSchema>;
export type HeatmapData = Static<typeof HeatmapDataSchema>;
export type TimelineData = Static<typeof TimelineDataSchema>;
export type GanttData = Static<typeof GanttDataSchema>;
export type QuadrantData = Static<typeof QuadrantDataSchema>;
export type ChartAxis = Static<typeof ChartAxisSchema>;

function chartFields(chartType: TSchema, data: TSchema) {
  return {
    chartType,
    title: Type.String(),
    summary: Type.String(),
    source: Type.Optional(Type.String()),
    focal: Type.Optional(Type.String()),
    x: Type.Optional(ChartAxisSchema),
    y: Type.Optional(ChartAxisSchema),
    data,
  };
}

/** The block schema: chartType is any of the 7, and data is any of the 7 shapes. */
export const ChartState = Type.Object(
  chartFields(
    Type.Union(CHART_TYPES.map((type) => Type.Literal(type))),
    Type.Union(CHART_TYPES.map((type) => CHART_DATA_SCHEMAS[type])),
  ),
  closed,
);

/** One closed schema per chart type, with data fixed to that type's shape. */
const PER_TYPE = new Map(
  CHART_TYPES.map((type) => [
    type,
    TypeCompiler.Compile(Type.Object(chartFields(Type.Literal(type), CHART_DATA_SCHEMAS[type]), closed)),
  ] as const),
);

type ChartStateBase = {
  title: string;
  summary: string;
  source?: string;
  focal?: string;
  x?: ChartAxis;
  y?: ChartAxis;
};

/** A chart's props, with data narrowed by chartType. */
export type ChartSpec =
  | (ChartStateBase & { chartType: "bar"; data: BarData })
  | (ChartStateBase & { chartType: "line"; data: LineData })
  | (ChartStateBase & { chartType: "scatter"; data: ScatterData })
  | (ChartStateBase & { chartType: "heatmap"; data: HeatmapData })
  | (ChartStateBase & { chartType: "timeline"; data: TimelineData })
  | (ChartStateBase & { chartType: "gantt"; data: GanttData })
  | (ChartStateBase & { chartType: "quadrant"; data: QuadrantData });

export function isChartType(value: unknown): value is ChartType {
  return typeof value === "string" && (CHART_TYPES as readonly string[]).includes(value);
}

/**
 * Schema findings against the one shape that chartType selects. An unknown
 * chartType gives one finding on chartType alone, not one per data shape.
 */
function perTypeIssues(props: Record<string, unknown>, basePath: string): DocValidationIssue[] {
  if (!isChartType(props.chartType)) {
    return [{ path: `${basePath}.chartType`, message: `chartType must be one of: ${CHART_TYPES.join(", ")}` }];
  }
  const compiled = PER_TYPE.get(props.chartType)!;
  if (compiled.Check(props)) return [];
  return schemaIssues(compiled.Errors(props), basePath);
}

/** Shape rules beyond the schema: the lengths that must agree, so the renderer can trust the spec. */
function shapeIssues(spec: ChartSpec, basePath: string): DocValidationIssue[] {
  const issues: DocValidationIssue[] = [];
  const data = `${basePath}.data`;
  switch (spec.chartType) {
    case "bar":
      spec.data.series.forEach((series, index) => {
        if (series.values.length !== spec.data.categories.length) {
          issues.push({
            path: `${data}.series[${index}].values`,
            message: `data.series[${index}].values has ${series.values.length} values, and data.categories has ${spec.data.categories.length}.`,
          });
        }
      });
      break;
    case "line":
      spec.data.x.forEach((value, index) => {
        const ok =
          spec.data.xType === "number"
            ? typeof value === "number"
            : typeof value === "string" &&
              (spec.data.xType === "category" || (IsoDateRe.test(value) && !Number.isNaN(parseChartDate(value))));
        if (!ok) {
          issues.push({
            path: `${data}.x[${index}]`,
            message:
              spec.data.xType === "date"
                ? `data.x[${index}] must be an ISO 8601 date, because xType is date.`
                : `data.x[${index}] must be a ${spec.data.xType === "number" ? "number" : "string"}, because xType is ${spec.data.xType}.`,
          });
        }
      });
      spec.data.series.forEach((series, index) => {
        if (series.values.length !== spec.data.x.length) {
          issues.push({
            path: `${data}.series[${index}].values`,
            message: `data.series[${index}].values has ${series.values.length} values, and data.x has ${spec.data.x.length}.`,
          });
        }
      });
      break;
    case "heatmap":
      if (spec.data.values.length !== spec.data.rows.length) {
        issues.push({
          path: `${data}.values`,
          message: `data.values has ${spec.data.values.length} rows, and data.rows has ${spec.data.rows.length}.`,
        });
      }
      spec.data.values.forEach((row, index) => {
        if (row.length !== spec.data.cols.length) {
          issues.push({
            path: `${data}.values[${index}]`,
            message: `data.values[${index}] has ${row.length} cells, and data.cols has ${spec.data.cols.length}.`,
          });
        }
      });
      break;
    case "timeline":
      spec.data.events.forEach((event, index) => {
        if (Number.isNaN(parseChartDate(event.date))) {
          issues.push({ path: `${data}.events[${index}].date`, message: `data.events[${index}].date is not a real date.` });
        }
      });
      break;
    case "gantt":
      spec.data.tasks.forEach((task, index) => {
        for (const key of ["start", "end"] as const) {
          if (Number.isNaN(parseChartDate(task[key]))) {
            issues.push({ path: `${data}.tasks[${index}].${key}`, message: `data.tasks[${index}].${key} is not a real date.` });
          }
        }
      });
      if (spec.data.today !== undefined && Number.isNaN(parseChartDate(spec.data.today))) {
        issues.push({ path: `${data}.today`, message: "data.today is not a real date." });
      }
      break;
    case "scatter":
    case "quadrant":
      break;
  }
  return issues;
}

const IsoDateRe = new RegExp(IsoDate.pattern!);

/**
 * Milliseconds for an ISO 8601 chart date, always in UTC. JavaScript reads a
 * date-time with no offset (2026-03-01T09:00) in the host's local time zone,
 * so the same spec would draw at different places on different machines.
 * NaN when the text is not a real date.
 */
export function parseChartDate(value: string): number {
  // Engines differ on an impossible day such as 2026-02-30: some roll it into March. Refuse it here.
  const calendar = /^(\d{4})-(\d{2})-(\d{2})/.exec(value);
  if (calendar) {
    const [year, month, day] = [Number(calendar[1]), Number(calendar[2]), Number(calendar[3])];
    const check = new Date(Date.UTC(year, month - 1, day));
    if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return Number.NaN;
  }
  const hasTime = value.includes("T");
  const hasOffset = /(Z|[+-]\d{2}:\d{2})$/.test(value);
  return Date.parse(hasTime && !hasOffset ? `${value}Z` : value);
}

export const chartState: BlockStateDefinition = {
  schema: ChartState,
  carriesText: false,
  schemaIssues: (props, basePath) => perTypeIssues(props, basePath),
  check(props, basePath) {
    // The block schema passed, so chartType is valid. A data shape of
    // another chart type still passes the union: match it to chartType.
    const mismatch = perTypeIssues(props, basePath);
    if (mismatch.length > 0) return mismatch;
    return shapeIssues(props as unknown as ChartSpec, basePath);
  },
};

"use client";

import type { DocBlock } from "../../doc-schema";
import type { ComponentBundle } from "../types";
import { readChartSpec } from "./read";
import type { ChartSpec } from "./state";

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value).replace(/\|/g, "\\|").replace(/\n/g, " ");
}

function table(header: readonly string[], rows: readonly (readonly unknown[])[]): string {
  if (rows.length === 0) return "";
  return [
    `| ${header.map(cell).join(" | ")} |`,
    `| ${header.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
  ].join("\n");
}

function dataTable(spec: ChartSpec): string {
  switch (spec.chartType) {
    case "bar":
      return table(
        ["category", ...spec.data.series.map((series) => series.name)],
        spec.data.categories.map((category, index) => [category, ...spec.data.series.map((series) => series.values[index])]),
      );
    case "line":
      return table(
        ["x", ...spec.data.series.map((series) => series.name)],
        spec.data.x.map((x, index) => [x, ...spec.data.series.map((series) => series.values[index])]),
      );
    case "scatter":
      return table(["id", "x", "y", "label"], spec.data.points.map((point) => [point.id, point.x, point.y, point.label]));
    case "heatmap":
      return table(
        ["row", ...spec.data.cols],
        spec.data.rows.map((row, index) => [row, ...(spec.data.values[index] ?? [])]),
      );
    case "timeline":
      return table(
        ["id", "date", "label", "milestone"],
        spec.data.events.map((event) => [event.id, event.date, event.label, event.milestone ? "yes" : ""]),
      );
    case "gantt":
      return table(
        ["id", "task", "phase", "start", "end"],
        spec.data.tasks.map((task) => [task.id, task.task, task.phase, task.start, task.end]),
      );
    case "quadrant":
      return table(["id", "name", "x", "y"], spec.data.items.map((item) => [item.id, item.name, item.x, item.y]));
  }
}

/**
 * Markdown form: a bold title line with the chart type and focal item, the
 * summary, and the data as a table. docs_search and the publish search index
 * read this form, so a search for the chart title finds the page.
 */
export function projectChart(block: DocBlock): string {
  const read = readChartSpec(block.props);
  const chartType = typeof block.props.chartType === "string" ? block.props.chartType : "chart";
  const title = typeof block.props.title === "string" && block.props.title.trim() ? block.props.title.trim() : "";
  const focal = typeof block.props.focal === "string" && block.props.focal.trim() ? `, focal ${block.props.focal.trim()}` : "";
  const header = `**Chart${title ? `: ${title}` : ""}** (${chartType}${focal})`;
  const summary = typeof block.props.summary === "string" ? block.props.summary.trim() : "";
  const data = read.ok ? dataTable(read.spec) : "";
  return [header, summary, data].filter((part) => part !== "").join("\n\n");
}

export const chartAgentView: ComponentBundle["agentView"] = (block) =>
  block.type === "chart" ? projectChart(block) : null;

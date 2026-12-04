// The chart specs behind the judge.diagram-readable chart eval fixtures in this folder.
// Each <id>.svg is the exact SVG that chartRasterSvg sends to resvg for the spec, and
// <id>.png is its raster. judge.test.ts re-renders each spec and compares the SVG, so a
// renderer change that would alter a fixture fails until the fixtures are regenerated.
const regions = ["Tokyo", "Frankfurt", "Virginia", "Oregon", "Sydney"];
const weeks = Array.from({ length: 12 }, (_, i) => `W${i + 1}`);

export const CHART_FIXTURE_SPECS: Record<string, Record<string, unknown>> = {
  // tune, true: twelve quadrant items (at the cap) packed near one point, so the dots form one blob and most names drop.
  "drc-t1": { chartType: "quadrant", title: "Effort vs impact", summary: "Most items sit in the high quadrant.", data: { xAxis: ["Low effort", "High effort"], yAxis: ["Low impact", "High impact"], items: Array.from({ length: 12 }, (_, i) => ({ id: `q${i}`, name: `Migrate the legacy store ${i + 1}`, x: 0.62 + (i % 4) * 0.008, y: 0.64 + Math.floor(i / 4) * 0.008 })) } },
  // tune, true: eight categories (at the cap) whose long names all truncate to the same prefix.
  "drc-t2": { chartType: "bar", title: "Errors by endpoint", summary: "The last endpoint has the most errors.", data: { categories: Array.from({ length: 8 }, (_, i) => `docs-server-endpoint-handler-${i + 1}`), series: [{ name: "Errors", values: [4, 7, 9, 12, 15, 19, 22, 30] }] } },
  // tune, false: clean 4-bar chart with one focal bar.
  "drc-t3": { chartType: "bar", title: "Weekly saves", summary: "W3 peaked.", focal: "W3", data: { categories: ["W1", "W2", "W3", "W4"], series: [{ name: "Saves", values: [12, 18, 31, 22] }] } },
  // tune, false (hard negative, no finding): five converging lines with a legend; every name stays readable.
  "drc-t4": { chartType: "line", title: "p95 latency by region", summary: "Regions converge by W4.", y: { label: "ms" }, data: { xType: "category", x: ["W1", "W2", "W3", "W4"], series: regions.map((r, i) => ({ name: `Region ${r}`, values: [10 + i * 5, 12 + i * 3, 14 + i, 15 + i * 0.1] })) } },
  // tune, true: five series (at the cap) packed into one thin band on a 0-based axis, so the lines braid over each other, and their end labels truncate to one prefix.
  "drc-t5": { chartType: "line", title: "p95 latency by service", summary: "All services stay near 31 ms.", y: { label: "ms", min: 0 }, data: { xType: "category", x: weeks, series: Array.from({ length: 5 }, (_, s) => ({ name: `docs-server-background-worker-${s + 1}`, values: weeks.map((_, w) => 30 + ((w * 3 + s * 2) % 5) * 0.4) })) } },
  // tune, false (hard negative with a chart.cap finding): ten short, readable bars, one over the cap of 8.
  "drc-t6": { chartType: "bar", title: "Deploys by month", summary: "Deploys rose each month.", data: { categories: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct"], series: [{ name: "Deploys", values: [3, 4, 6, 7, 9, 10, 12, 13, 15, 17] }] } },
  // held-out, true: an in-cap heatmap (7 rows, 8 columns) whose column names all truncate to the same errors-in-… prefix.
  "drc-h1": { chartType: "heatmap", title: "Errors by service and hour", summary: "Errors spread across the day.", data: { rows: ["docs-server", "docs-mcp", "workbench", "viewer", "publish", "index", "cli"], cols: Array.from({ length: 8 }, (_, i) => `errors-in-window-starting-${String(i * 3).padStart(2, "0")}:00`), values: Array.from({ length: 7 }, (_, r) => Array.from({ length: 8 }, (_, c) => (c * 7 + r * 13) % 50)) } },
  // held-out, true: five gantt task names truncated to the same prefix.
  "drc-h2": { chartType: "gantt", title: "Store rewrite plan", summary: "Five overlapping steps.", data: { tasks: Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, task: `Rewrite the document store migration path step ${i}`, start: `2026-01-0${1 + i}`, end: `2026-01-${10 + i}` })) } },
  // held-out, false (hard negative with a chart.cap finding): 24 labeled scatter points placed apart, some with leader lines.
  "drc-h3": { chartType: "scatter", title: "Latency vs payload", summary: "No outliers.", data: { points: Array.from({ length: 24 }, (_, i) => ({ id: `p${i}`, x: 10 + (i % 6) * 0.3, y: 20 + Math.floor(i / 6) * 0.3, label: `service-${i}-handler` })) } },
  // held-out, false: clean gantt with short task names and a today line.
  "drc-h4": { chartType: "gantt", title: "Launch plan", summary: "Build ends before review.", data: { today: "2026-01-08", tasks: [
    { id: "a", task: "Design", start: "2026-01-01", end: "2026-01-05" },
    { id: "b", task: "Build", start: "2026-01-04", end: "2026-01-12" },
    { id: "c", task: "Review", start: "2026-01-12", end: "2026-01-15" },
  ] } },
  // held-out, true: an in-cap grouped bar (2 series) whose two series names truncate to one legend prefix and whose categories truncate alike.
  "drc-h5": { chartType: "bar", title: "Saves by workspace", summary: "The second build saves more each week.", data: { categories: Array.from({ length: 8 }, (_, i) => `workspace-documents-folder-${i + 1}`), series: [
    { name: "docs-workbench-production-build-before", values: [5, 8, 6, 9, 7, 10, 8, 11] },
    { name: "docs-workbench-production-build-after", values: [7, 9, 9, 12, 10, 13, 12, 15] },
  ] } },
  // held-out, false: clean 3x4 heatmap with short names and readable values.
  "drc-h6": { chartType: "heatmap", title: "Saves by team and quarter", summary: "Docs saves the most in Q4.", focal: "Docs", data: { rows: ["Docs", "Canvas", "Infra"], cols: ["Q1", "Q2", "Q3", "Q4"], values: [[12, 18, 24, 31], [8, 9, 11, 10], [4, 6, 5, 7]] } },
};


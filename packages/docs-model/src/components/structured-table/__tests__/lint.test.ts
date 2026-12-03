import { describe, expect, test } from "bun:test";
import type { DocDocument } from "../../../doc-schema";
import { runLintRules } from "../../../lint/engine";
import { structuredTableLintRules } from "../lint";

function docWithTable(props: Record<string, unknown>): DocDocument {
  return {
    schemaVersion: 1,
    id: "t-doc",
    title: "Table Test",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["tbl"] },
      tbl: { id: "tbl", type: "structured-table", props, children: [] },
    },
  };
}

describe("structured-table lint rules (cp6)", () => {
  test("clean table passes with zero findings", () => {
    const doc = docWithTable({
      columns: ["Client", "Transport", "Auth"],
      rows: [
        ["Claude", "MCP stdio", "Local token"],
        ["Pi", "Bridge", "Local token"],
      ],
    });
    expect(runLintRules(doc, { phase: "complete" }, structuredTableLintRules).findings).toEqual([]);
  });

  test("flags empty rows, empty/duplicate headers, >6 columns, >40-word cells, and single-row advisory", () => {
    const empty = runLintRules(
      docWithTable({ columns: ["A", "B"], rows: [] }),
      { phase: "complete" },
      structuredTableLintRules,
    ).findings;
    expect(empty.map((f) => f.ruleId)).toContain("structured-table.empty-rows");

    const badHeaders = runLintRules(
      docWithTable({ columns: ["Name", "", "name"], rows: [["a", "b", "c"], ["d", "e", "f"]] }),
      { phase: "complete" },
      structuredTableLintRules,
    ).findings;
    expect(badHeaders.filter((f) => f.ruleId === "structured-table.header-names")).toHaveLength(2);

    const wide = runLintRules(
      docWithTable({ columns: ["C1", "C2", "C3", "C4", "C5", "C6", "C7"], rows: [["1", "2", "3", "4", "5", "6", "7"], ["a", "b", "c", "d", "e", "f", "g"]] }),
      { phase: "complete" },
      structuredTableLintRules,
    ).findings;
    expect(wide.map((f) => f.ruleId)).toContain("structured-table.column-cap");

    const dense = runLintRules(
      docWithTable({
        columns: ["Item", "Details"],
        rows: [
          ["One", Array(45).fill("word").join(" ")],
          ["Two", "Short."],
        ],
      }),
      { phase: "complete" },
      structuredTableLintRules,
    ).findings;
    expect(dense.map((f) => f.ruleId)).toContain("structured-table.cell-density");

    const single = runLintRules(
      docWithTable({ columns: ["Key", "Value"], rows: [["Only", "One"]] }),
      { phase: "complete" },
      structuredTableLintRules,
    ).findings;
    expect(single.map((f) => f.ruleId)).toEqual(["structured-table.single-row"]);
  });

  test("reads marked DeltaSpan[] column headers and body cells accurately", () => {
    const markedClean = docWithTable({
      columns: [
        [{ insert: "Field", attributes: { bold: true } }],
        [{ insert: "flag", attributes: { code: true } }],
      ],
      rows: [
        [[{ insert: "id", attributes: { code: true } }], "Unique key"],
        [[{ insert: "mode", attributes: { code: true } }], "Gate or advise"],
      ],
    });
    expect(runLintRules(markedClean, { phase: "complete" }, structuredTableLintRules).findings).toEqual([]);

    const markedDupHeader = docWithTable({
      columns: [
        [{ insert: "Name", attributes: { bold: true } }],
        "name",
      ],
      rows: [
        ["a", "b"],
        ["c", "d"],
      ],
    });
    expect(
      runLintRules(markedDupHeader, { phase: "complete" }, structuredTableLintRules).findings.map((f) => f.ruleId),
    ).toEqual(["structured-table.header-names"]);
  });

  test("stable evidence keys keep pre-existing table violations non-blocking across unrelated edits", () => {
    const legacyLongCell = Array(45).fill("legacyword").join(" ");
    const baseline = docWithTable({
      columns: ["C1", "", "C3", "C4", "C5", "C6", "C7", "C8", "C9"],
      rows: [
        ["a", legacyLongCell, "c", "d", "e", "f", "g", "h", "i"],
        ["1", "2", "3", "4", "5", "6", "7", "8", "9"],
      ],
    });

    // Reduce 9 -> 8 columns, shift empty header index right by inserting a column, and shift legacyLongCell down by inserting a new row.
    const edited = docWithTable({
      columns: ["Inserted", "C1", "", "C3", "C4", "C5", "C6", "C7"],
      rows: [
        ["new", "row", "short", "c", "d", "e", "f", "g"],
        ["x", "a", legacyLongCell, "c", "d", "e", "f", "g"],
        ["y", "1", "2", "3", "4", "5", "6", "7"],
      ],
    });

    const findings = runLintRules(edited, { phase: "complete", baseline }, structuredTableLintRules).findings;
    expect(findings.length).toBeGreaterThanOrEqual(3);
    expect(findings.every((f) => f.introduced === false)).toBe(true);

    // Adding a BRAND-NEW dense cell marks only that new finding as introduced: true.
    const newLongCell = Array(42).fill("addedword").join(" ");
    const withNewDense = docWithTable({
      columns: ["Inserted", "C1", "", "C3", "C4", "C5", "C6", "C7"],
      rows: [
        ["new", newLongCell, "short", "c", "d", "e", "f", "g"],
        ["x", "a", legacyLongCell, "c", "d", "e", "f", "g"],
        ["y", "1", "2", "3", "4", "5", "6", "7"],
      ],
    });
    const introduced = runLintRules(withNewDense, { phase: "complete", baseline }, structuredTableLintRules)
      .findings.filter((f) => f.introduced);
    expect(introduced.map((f) => f.ruleId)).toEqual(["structured-table.cell-density"]);
  });
});

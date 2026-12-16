import { expect, test } from "bun:test";
import type { DocBlock } from "../../doc-schema";
import { lintDocument } from "../../lint";
import { document, paragraph } from "../../lint/fixtures";

const table: DocBlock = { id: "fields", type: "structured-table", children: [],
  props: { columns: ["Field", "Value"], rows: [["Name", "Lee"], ["City", "London"]] } };
const bullet = (id: string, ...text: NonNullable<DocBlock["text"]>): DocBlock =>
  ({ id, type: "list-item", props: {}, children: [], text });
const bold = (insert: string) => ({ insert, attributes: { bold: true as const } });
const first = bullet("a", bold("If ready"), { insert: ", save." });
const plain = bullet("b", { insert: "If busy, wait." });
const check = (...blocks: DocBlock[]) => lintDocument(document(...blocks), { phase: "complete" })
  .findings.filter((f) => f.ruleId === "writing.mixed-condition-bold");

test("reports one warning on the first plain or partly bold condition in either order", () => {
  const partial = bullet("c", bold("If "), { insert: "busy, wait." });
  expect(check(table, plain, first, partial)).toMatchObject([
    { blockId: "b", evidence: "If busy", severity: "warning" },
  ]);
  expect(check(table, first, partial).map((f) => f.blockId)).toEqual(["c"]);
});

test("ignores comma, whitespace and action styling across spans", () => {
  expect(check(table, first, bullet("b", bold("If"), { insert: " " }, bold("busy,"), { insert: " wait." }))).toEqual([]);
  expect(check(table, first, bullet("b", { insert: "If busy, " }, { insert: "wait", attributes: { code: true } }))).toHaveLength(1);
});

test("requires an adjacent run of simple unordered siblings after a table", () => {
  const gap = paragraph("gap", "Other options.");
  expect(check(first, plain)).toEqual([]);
  expect(check(table, paragraph("compare", "Compare the two fields."), first, plain)).toHaveLength(1);
  expect(check(table, gap, paragraph("another", "More options."), first, plain)).toEqual([]);
  expect(check(table, { ...gap, type: "heading" }, first, plain)).toEqual([]);
  expect(check(table, first, gap, plain)).toEqual([]);
  expect(check(table, first, { ...plain, props: { ordered: true } })).toEqual([]);
  expect(check(table, first, { ...plain, props: { checked: false } })).toEqual([]);
  const nested = document(table, { ...first, children: ["b"] });
  nested.blocks.b = plain;
  expect(lintDocument(nested, { phase: "complete" }).findings.some((f) => f.ruleId === "writing.mixed-condition-bold")).toBe(false);
});

test("skips uniform lists and ambiguous or missing conditions", () => {
  expect(check(table, plain, bullet("c", { insert: "If ready, save." }))).toEqual([]);
  for (const item of [
    bullet("b", { insert: "When busy, wait." }),
    bullet("b", { insert: "If busy wait." }),
    bullet("b", { insert: "If busy," }),
    bullet("b", { insert: 'If the value is "Last, First", swap the names.' }),
    bullet("b", { insert: "If " }, { insert: "busy", attributes: { code: true } }, { insert: ", wait." }),
    bullet("b", { insert: "If " }, { insert: "busy", attributes: { reference: { kind: "doc", path: "docs/busy" } } }, { insert: ", wait." }),
  ]) expect(check(table, first, item)).toEqual([]);
});

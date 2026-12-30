import { expect, test } from "bun:test";
import type { DocBlock } from "../doc-schema";
import { runLintRules } from "../lint/engine";
import { document, paragraph } from "../lint/fixtures";
import { totalProseRule, wallOfTextRule } from "./page-density";

const words = (n: number) => Array(n).fill("word").join(" ");
const wall = (...blocks: DocBlock[]) =>
  runLintRules(document(...blocks), { phase: "complete" }, [wallOfTextRule]).findings;

test("a wall needs three consecutive paragraphs and more than 120 words", () => {
  const a = paragraph("a", words(60));
  const b = paragraph("b", words(60));
  const c = paragraph("c", "Stop.");
  expect(wall(a, paragraph("long", words(61)))).toEqual([]);
  expect(wall(a, paragraph("short", words(59)), c)).toEqual([]);
  expect(wall(a, b, c).map((f) => f.blockId)).toEqual(["c"]);
  expect(wall(a, b, { ...c, type: "heading" }, paragraph("d", words(80)))).toEqual([]);
});

test("navigation links break a prose run but a paragraph can contain a link", () => {
  const a = paragraph("a", words(60));
  const b = paragraph("b", words(60));
  const link = { insert: "Next page", attributes: { link: "https://example.com" } };
  const links = { ...paragraph("links", ""), text: [link, { insert: " · " }, link] };
  expect(wall(a, b, links)).toEqual([]);
  expect(wall(a, b, { ...links, text: [{ insert: "See " }, link] })).toHaveLength(1);
});

test("page totals count visible prose once across nested items, callouts and rich tables", () => {
  const doc = document(
    paragraph("p", words(790)),
    { ...paragraph("callout", "Stop here."), type: "callout", props: { title: "Drilling" }, children: ["step"] },
    { id: "table", type: "structured-table", children: [], props: {
      columns: ["Part", "Count"], rows: [["Plate", [{ insert: "Two", attributes: { bold: true } }, { insert: " brackets" }]]],
    } },
    { ...paragraph("code", words(20)), type: "code" },
    { ...paragraph("html", words(20)), type: "html", props: { html: words(20) } },
  );
  doc.blocks.step = { ...paragraph("step", "Check twice."), type: "list-item", props: { ordered: true, metadata: words(20) } };
  doc.blocks.orphan = paragraph("orphan", words(20));
  doc.blocks.p!.text!.push({ insert: words(20), attributes: { code: true } });
  const total = () => runLintRules(doc, { phase: "complete" }, [totalProseRule]).findings;
  expect(total()).toEqual([]);
  doc.blocks.step.text!.push({ insert: " Stop." });
  expect(total().map((f) => f.evidence)).toEqual(["801 prose words on page"]);
});

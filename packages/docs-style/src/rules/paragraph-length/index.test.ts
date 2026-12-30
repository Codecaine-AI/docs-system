import { expect, test } from "bun:test";
import type { DocBlock, DocDocument } from "@codecaine-ai/docs-model";
import { orderedBlocks } from "@codecaine-ai/docs-model/lint/engine";
import { thresholds } from "../../profile";
import { paragraphLengthRule } from "./index";

function block(id: string, type: DocBlock["type"], text: string): DocBlock {
  return { id, type, props: {}, text: [{ insert: text }], children: [] };
}

function detect(...blocks: DocBlock[]) {
  const root: DocBlock = { id: "root", type: "paragraph", props: {}, children: blocks.map((b) => b.id) };
  const document: DocDocument = { schemaVersion: 1, id: "test", root: "root", blocks: Object.fromEntries([root, ...blocks].map((b) => [b.id, b])) };
  return paragraphLengthRule.detect!({ document, blocks: orderedBlocks(document) });
}

const sentences = (count: number, words = 13) => Array.from({ length: count }, () => "Read " + "this ".repeat(words - 2) + "page.").join(" ");

test("only paragraphs above both the sentence and word limits need a split", () => {
  expect(detect(block("short", "paragraph", sentences(5, 12)), block("four", "paragraph", sentences(4, 17)))).toEqual([]);
  const found = detect(block("long", "paragraph", sentences(5, 12) + " More."));
  expect(found).toMatchObject([{ blockId: "long", field: "text", message: expect.stringContaining("6 sentences and 61 words") }]);
  expect(found[0]).not.toHaveProperty("sentence");
});

test("only paragraph blocks are paragraphs", () => {
  const many = sentences(thresholds.paragraphSentences + 1);
  expect(detect(block("li", "list-item", many), block("c", "callout", many))).toEqual([]);
});

import { expect, test } from "bun:test";
import { openingLengthRule } from "./index";
import { document, paragraph } from "../../lint/fixtures";
import { orderedBlocks } from "../../lint/engine";
import type { DocDocument } from "../../doc-schema";
const check = (doc: DocDocument) =>
  openingLengthRule.check({ document: doc, blocks: orderedBlocks(doc) });
test("opening length needs both more than four sentences and more than 60 words", () => {
  const opening = (text: string) => check(document(paragraph("p", text)));
  const start = "One. Two. Three. Four. ";
  expect(opening(start + "Word ".repeat(56))).toEqual([]);
  expect(opening("One. Two. Three. " + "Word ".repeat(58))).toEqual([]);
  expect(opening(start + "Word ".repeat(57))).toHaveLength(1);
});

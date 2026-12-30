import { expect, test } from "bun:test";
import { listItemSentencesRule } from "./index";
import { document, paragraph } from "../../lint/fixtures";
import { orderedBlocks } from "../../lint/engine";
import type { DocBlock, DocDocument } from "../../doc-schema";
const check = (doc: DocDocument) =>
  listItemSentencesRule.check({ document: doc, blocks: orderedBlocks(doc) });
const item = (id: string, text: string): DocBlock => ({
  ...paragraph(id, text),
  type: "list-item",
});
test.each([
  ["list-item-sentences detects its condition and accepts the corrected form", () => {
    expect(
      check(document(item("i", "The build runs. Tests follow. Docs ship."))),
    ).toHaveLength(1);
    const parent = item("i", "The build runs. Tests follow.");
    parent.children = ["c"];
    const doc = document(parent);
    doc.blocks.c = item("c", "Docs ship. Tags follow.");
    expect(check(doc)).toEqual([]);
  }],
  ["periods inside code spans do not end a sentence", () => {
    expect(
      check(document(item("i", "Run `a. B. C.` first. Then publish."))),
    ).toEqual([]);
  }],
])("%s", (_title: string, run: () => void | Promise<void>) => run());

test("only numbered steps can include an action, check and stop in three sentences", () => {
  const step = item("step", "Fit the plate. Check the gap. Stop if it moves.");
  expect(check(document(step))).toHaveLength(1);
  step.props.ordered = true;
  expect(check(document(step))).toEqual([]);
  step.text!.push({ insert: " Ask for help." });
  expect(check(document(step))).toHaveLength(1);
});

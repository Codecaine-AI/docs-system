import { expect, test } from "bun:test";
import { calloutFocusRule } from "./index";
import { document, paragraph } from "../../lint/fixtures";
import { orderedBlocks } from "../../lint/engine";
import type { DocBlock, DocDocument } from "../../doc-schema";

const check = (doc: DocDocument) => calloutFocusRule.check({ document: doc, blocks: orderedBlocks(doc) });
const callout = (id: string, body: string, props: Record<string, unknown> = {}): DocBlock => ({ ...paragraph(id, body), type: "callout", props: { tone: "warning", ...props } });
const fields = (doc: DocDocument) => check(doc).map((m) => `${m.blockId} ${m.field}`);

test.each([
  ["flags a title that repeats the printed label", () => {
    const doc = document(callout("c", "Place a feature in docs-viewer when every host needs it.", { tone: "decision", title: "Decided: Place a Feature by Who Wants It" }));
    expect(fields(doc)).toEqual(["c props.title"]);
  }],
  ["flags a title that repeats the body's first sentence", () => {
    const doc = document(callout("c", "The service refuses content writes until the task reads the style guidance.", { title: "Content writes wait for the style read" }));
    expect(fields(doc)).toEqual(["c props.title"]);
  }],
])("%s", (_title: string, run: () => void | Promise<void>) => run());

test.each([
  ["accepts a title that names a fact the body does not state, and a callout with no title", () => {
    expect(check(document(callout("c", "The sweep function works in memory only. It returns the changes for each page.", { tone: "info", title: "A sweep changes nothing on disk" })))).toEqual([]);
    expect(check(document(callout("c", "Never read doc.json directly.")))).toEqual([]);
  }],
  ["a title that opens with another tone's word, or with a tone word under a kind, passes", () => {
    expect(check(document(callout("c", "The rate counts runs that end with an accepted page.", { tone: "info", title: "Success rate per round" })))).toEqual([]);
    expect(check(document(callout("c", "Two lanes may touch the theme file.", { tone: "warning", kind: "Boundary under review", title: "Warning lights on shared files" })))).toEqual([]);
  }],
])("%s", (_title: string, run: () => void | Promise<void>) => run());

test("flags a body of more than two sentences, counting nested paragraphs", () => {
  const long = callout("c", "Place a feature by who wants it. Rendering belongs to the viewer.", { tone: "info" });
  const doc = { ...document(long), blocks: { ...document(long).blocks, c: { ...long, children: ["p"] }, p: paragraph("p", "Saving belongs to the host.") } };
  expect(fields(doc)).toEqual(["c text"]);
  expect(check(document(callout("c", "Place a feature by who wants it. Rendering belongs to the viewer.")))).toEqual([]);
});

test("a warning and a precaution fit inside one callout as bullets", () => {
  const warning = callout("c", "", { title: "You cannot undo a reset" });
  const doc = document(warning);
  for (const [id, body] of [["loss", "Reset clears every split."], ["save", "Export your times first."]] as const) {
    warning.children.push(id);
    doc.blocks[id] = { ...paragraph(id, body), type: "list-item", props: { ordered: false } };
  }
  expect(check(doc)).toEqual([]);
  doc.blocks.c!.text = [{ insert: "You could lose your times." }];
  expect(check(doc)).toEqual([]);
  warning.text = [{ insert: "Stop. Check first. Ask for help." }];
  expect(fields(doc)).toEqual(["c text"]);
});

test("bullets below a warning do not count toward its sentence limit", () => {
  const warning = callout("c", "You cannot undo a reset.");
  const details = ["Reset clears every split.", "Export your times first."].map((body, i): DocBlock =>
    ({ ...paragraph("detail-" + i, body), type: "list-item", props: { ordered: false } }));
  expect(check(document(warning, ...details))).toEqual([]);
});

test.each(["risk", "warning"])("%s allows four sentences and 40 words, with both limits enforced", (tone) => {
  const body = (text: string) => fields(document(callout("c", text, { tone })));
  expect(body("Stop. Check. Wait. " + "Word ".repeat(37))).toEqual([]);
  expect(body("Stop. Check. Wait. Ask. Confirm.")).toEqual(["c text"]);
  expect(body("Word ".repeat(41))).toEqual(["c text"]);
});

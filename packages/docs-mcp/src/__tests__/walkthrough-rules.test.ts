import { expect, test } from "bun:test";
import type { DocDocument } from "@codecaine-ai/docs-model";
import { runCp4CheckRules, runWriteGate } from "../gate";

function page(text: string): DocDocument {
  return { id: "guide", root: "root", schemaVersion: 1, blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p"] },
    p: { id: "p", type: "paragraph", props: {}, children: [], text: [{ insert: text }] },
  } };
}

test("the task gate keeps meaningful qualifiers and distinguishes plans from requirements", async () => {
  const doc = page("Turn the nut until it is just snug. The next version could show the load. It would stop at the limit.");
  const check = runCp4CheckRules(doc, null, "guide", "widget");
  expect(check.blocking).toEqual([]);
  expect(check.advisory).toContainEqual(expect.objectContaining({ check: "ste.filler" }));
  expect(check.advisory).toContainEqual(expect.objectContaining({ check: "ste.modal-verbs", problem: expect.stringContaining("planned behavior") }));
  const write = (doc: DocDocument) => runWriteGate({ doc, taskBaseline: null, pageKey: "guide", touchedBlocks: new Set(["p"]) });
  expect((await write(doc)).blocking).toEqual([]);
  for (const word of ["Simply", "Really", "Actually", "Just"]) {
    expect((await write(page(word + " turn the nut."))).blocking).toEqual([]);
  }
  const vague = page("Collect the stuff.");
  expect((await write(vague)).blocking).toContainEqual(expect.objectContaining({ check: "ste.filler" }));
  expect(runCp4CheckRules(vague, null, "guide").blocking).toContainEqual(expect.objectContaining({ check: "ste.filler" }));
});

test("the Docs System vocabulary cannot rename a screw thread in another project", () => {
  const doc = page("Check the thread on the screw.");
  const suggestion = (project?: string) => runCp4CheckRules(doc, null, "guide", project)
    .advisory.some(issue => issue.check === "ste.replacement" && issue.problem.includes("session"));
  expect(suggestion()).toBe(false);
  expect(suggestion("widget-12345678")).toBe(false);
  expect(suggestion("docs-system-12345678")).toBe(true);
  expect(suggestion("widget-12345678")).toBe(false);
});

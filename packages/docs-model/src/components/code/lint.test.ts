import { expect, test } from "bun:test";
import { codeExtraLintRules, lintDocument, runLintRules } from "../../lint";
import { document, paragraph } from "../../lint/fixtures";

const SOURCE = ["export function f() {", "  return 1;", "}"].join("\n");
const listing = (props: Record<string, unknown>) =>
  document(paragraph("intro", "Lines 1 to 3 of f.ts."), { id: "code", type: "code", props, text: [{ insert: SOURCE }], children: [] });
const flagged = (props: Record<string, unknown>) =>
  lintDocument(listing(props), { phase: "complete" }).findings
    .filter((finding) => finding.ruleId.startsWith("code."))
    .map((finding) => [finding.ruleId, finding.field, finding.message]);

test("a code block with no language is flagged at props.language", () => {
  expect(flagged({})).toEqual([["code.language", "props.language", "This code block has no language, so the page shows it as plain text with no language label."]]);
  expect(flagged({ language: "  " })).toHaveLength(1);
  expect(flagged({ language: "typescript" })).toEqual([]);
  expect(flagged({ language: "text" })).toEqual([]);
});

test("a note whose range reaches past the listing, covers no line or does not parse is flagged at its lines key", () => {
  const annotations = [
    { lines: "1-3", note: "In range." },
    { lines: "2-5", note: "Past the end." },
    { lines: "0", note: "No line." },
    { lines: "two", note: "Not a range." },
  ];
  expect(flagged({ language: "typescript", annotations })).toEqual([
    ["code.annotation-range", "props.annotations[1].lines", 'The note on lines "2-5" reaches line 5, but the listing has 3 lines, so the reader cannot pair it with its code.'],
    ["code.annotation-range", "props.annotations[2].lines", 'The note on lines "0" covers no line, so the reader cannot pair it with its code.'],
    ["code.annotation-range", "props.annotations[3].lines", 'The note on lines "two" has a part that is not a line number or a range, so the reader cannot pair it with its code.'],
  ]);
});

test("both rules are warnings that never block a completed page", () => {
  const report = lintDocument(listing({ annotations: [{ lines: "9", note: "Past the end." }] }), { phase: "complete" });
  expect(report.findings.filter((finding) => finding.ruleId.startsWith("code.")).map((finding) => finding.severity)).toEqual(["warning", "warning"]);
  expect(report.blocking).toEqual([]);
});

test("a JSON note counts the lines the viewer shows after it pretty-prints one-line JSON", () => {
  const doc = document(paragraph("intro", "The config."), {
    id: "json", type: "code", props: { language: "json", annotations: [{ lines: "2", note: "The only key." }] }, text: [{ insert: '{"a":1}' }], children: [],
  });
  expect(lintDocument(doc, { phase: "complete" }).findings.filter((finding) => finding.ruleId === "code.annotation-range")).toEqual([]);
});

test("cp7 rules flag empty body, fenced body (excluding markdown/mdx), blank annotation note, and >60 lines", () => {
  const emptyDoc = document(paragraph("intro", "Empty block."), {
    id: "c1", type: "code", props: { language: "ts" }, text: [{ insert: "   \n  " }], children: [],
  });
  expect(runLintRules(emptyDoc, { phase: "complete" }, codeExtraLintRules).findings.map((f) => f.ruleId)).toEqual(["code.empty"]);

  const fencedTs = document(paragraph("intro", "Fenced block."), {
    id: "c2", type: "code", props: { language: "ts" }, text: [{ insert: "```ts\nconst x = 1;\n```" }], children: [],
  });
  expect(runLintRules(fencedTs, { phase: "complete" }, codeExtraLintRules).findings.map((f) => f.ruleId)).toEqual(["code.fenced-body"]);

  const fencedMd = document(paragraph("intro", "Markdown fence example."), {
    id: "c3", type: "code", props: { language: "markdown" }, text: [{ insert: "```ts\nconst x = 1;\n```" }], children: [],
  });
  expect(runLintRules(fencedMd, { phase: "complete" }, codeExtraLintRules).findings).toEqual([]);

  const blankNote = document(paragraph("intro", "Blank note."), {
    id: "c4", type: "code", props: { language: "ts", annotations: [{ lines: "1", note: "   " }] }, text: [{ insert: "const x = 1;" }], children: [],
  });
  expect(runLintRules(blankNote, { phase: "complete" }, codeExtraLintRules).findings.map((f) => f.ruleId)).toEqual(["code.annotation-note"]);

  const longCode = Array.from({ length: 65 }, (_, i) => `const v${i} = ${i};`).join("\n");
  const longDoc = document(paragraph("intro", "Long block."), {
    id: "c5", type: "code", props: { language: "ts" }, text: [{ insert: longCode }], children: [],
  });
  expect(runLintRules(longDoc, { phase: "complete" }, codeExtraLintRules).findings.map((f) => f.ruleId)).toEqual(["code.length"]);
});

test("cp7 stable evidence keys keep pre-existing code violations non-blocking across unrelated edits", () => {
  const legacy70 = Array.from({ length: 70 }, (_, i) => `const v${i} = ${i};`).join("\n");
  const baseline = document(paragraph("intro", "Legacy listing."), {
    id: "c1", type: "code", props: { language: "ts", annotations: [{ lines: "1", note: "" }] }, text: [{ insert: legacy70 }], children: [],
  });
  // Trimming 70 -> 65 lines and adding a valid second annotation keeps both legacy findings introduced: false.
  const trimmed65 = Array.from({ length: 65 }, (_, i) => `const v${i} = ${i};`).join("\n");
  const edited = document(paragraph("intro", "Legacy listing."), {
    id: "c1",
    type: "code",
    props: { language: "ts", annotations: [{ lines: "1", note: "" }, { lines: "2", note: "Second line note." }] },
    text: [{ insert: trimmed65 }],
    children: [],
  });
  const findings = runLintRules(edited, { phase: "complete", baseline }, codeExtraLintRules).findings;
  expect(findings.length).toBe(2);
  expect(findings.every((f) => f.introduced === false)).toBe(true);
});

import { describe, expect, test } from "bun:test";
import type { DocDocument } from "../../../doc-schema";
import { runLintRules } from "../../../lint/engine";
import { MAX_PSEUDOCODE_CODE_CHARS, MAX_PSEUDOCODE_LINES, pseudocodeExtraLintRules } from "../lint";

function docWithPseudocode(text: string, props: Record<string, unknown> = {}): DocDocument {
  return {
    schemaVersion: 1,
    id: "ps-doc",
    title: "Pseudocode Test",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["ps"] },
      ps: {
        id: "ps",
        type: "pseudocode",
        props,
        text: text.length > 0 ? [{ insert: text }] : [],
        children: [],
      },
    },
  };
}

describe("pseudocode cp14 lint rules", () => {
  test("clean plain and diff pseudocode blocks pass with zero findings", () => {
    const plain = docWithPseudocode([
      "saveDocument(path, expectedHash)                // store.ts:142",
      "  read current hash from doc.json",
      "  if current hash does not equal expectedHash -> return 409",
      "  write updated doc.json atomically             // rename after fsync",
    ].join("\n"));
    expect(runLintRules(plain, { phase: "complete" }, pseudocodeExtraLintRules).findings).toEqual([]);

    const diff = docWithPseudocode([
      " highlightCode(code, language)",
      "-  return escapeHtml(code)",
      "+  return highlightWithShiki(code, language)",
    ].join("\n"), { diff: true });
    expect(runLintRules(diff, { phase: "complete" }, pseudocodeExtraLintRules).findings).toEqual([]);
  });

  test("flags empty, fenced-body, diff-no-changes, line-width (>80 before comment), and length (>45)", () => {
    expect(runLintRules(docWithPseudocode("   \n  "), { phase: "complete" }, pseudocodeExtraLintRules).findings.map((f) => f.ruleId)).toEqual([
      "pseudocode.empty",
    ]);

    const fenced = docWithPseudocode("```ts\nread config\n```");
    expect(runLintRules(fenced, { phase: "complete" }, pseudocodeExtraLintRules).findings.map((f) => f.ruleId)).toEqual([
      "pseudocode.fenced-body",
    ]);

    const tildeFenced = docWithPseudocode("~~~py\nread config\n~~~");
    expect(runLintRules(tildeFenced, { phase: "complete" }, pseudocodeExtraLintRules).findings.map((f) => f.ruleId)).toEqual([
      "pseudocode.fenced-body",
    ]);

    // Parser-style line mentioning backticks must NOT trigger pseudocode.fenced-body.
    const parserStep = docWithPseudocode("``` opens a fence -> push fence state\nread next line");
    expect(runLintRules(parserStep, { phase: "complete" }, pseudocodeExtraLintRules).findings).toEqual([]);

    const diffNoChanges = docWithPseudocode(" read config\n write output", { diff: true });
    expect(runLintRules(diffNoChanges, { phase: "complete" }, pseudocodeExtraLintRules).findings.map((f) => f.ruleId)).toEqual([
      "pseudocode.diff-no-changes",
    ]);

    // Line under 80 chars before // with a long comment must pass; URLs like https:// are not comments.
    const longCommentOnly = docWithPseudocode(
      `  set result to load(path)                                   // ${"x".repeat(60)}`,
    );
    expect(runLintRules(longCommentOnly, { phase: "complete" }, pseudocodeExtraLintRules).findings).toEqual([]);

    const longUrlLine = `  fetch https://docs.example.com/${"segment/".repeat(10)}doc.json`;
    expect(runLintRules(docWithPseudocode(longUrlLine), { phase: "complete" }, pseudocodeExtraLintRules).findings.map((f) => f.ruleId)).toEqual([
      "pseudocode.line-width",
    ]);

    const longCodeLine = "  " + "a".repeat(MAX_PSEUDOCODE_CODE_CHARS);
    const widthFindings = runLintRules(docWithPseudocode(longCodeLine), { phase: "complete" }, pseudocodeExtraLintRules).findings;
    expect(widthFindings.map((f) => f.ruleId)).toEqual(["pseudocode.line-width"]);

    // Blank spacer lines do not push a 44-step block over the 45-line cap.
    const spacedUnderCap = Array.from({ length: MAX_PSEUDOCODE_LINES - 1 }, (_, i) => `step ${i + 1}`).join("\n") + "\n\n\n";
    expect(runLintRules(docWithPseudocode(spacedUnderCap), { phase: "complete" }, pseudocodeExtraLintRules).findings).toEqual([]);

    const manyLines = Array.from({ length: MAX_PSEUDOCODE_LINES + 2 }, (_, i) => `step ${i + 1}`).join("\n");
    const lenFindings = runLintRules(docWithPseudocode(manyLines), { phase: "complete" }, pseudocodeExtraLintRules).findings;
    expect(lenFindings.map((f) => [f.ruleId, f.evidence])).toEqual([
      ["pseudocode.length", `lines ${MAX_PSEUDOCODE_LINES + 2}`],
    ]);
  });

  test("stable baseline keeps untouched legacy gated findings non-blocking while flagging newly added violations", () => {
    const baseline = docWithPseudocode(" read config\n write output", { diff: true });
    const untouched: DocDocument = {
      ...baseline,
      blocks: {
        ...baseline.blocks,
        root: { id: "root", type: "paragraph", props: {}, children: ["note", "ps"] },
        note: { id: "note", type: "paragraph", props: {}, text: [{ insert: "Added note." }], children: [] },
      },
    };
    const legacy = runLintRules(untouched, { phase: "complete", baseline }, pseudocodeExtraLintRules).findings;
    expect(legacy).toHaveLength(1);
    expect(legacy[0]!.ruleId).toBe("pseudocode.diff-no-changes");
    expect(legacy[0]!.introduced).toBe(false);

    const addedEmpty: DocDocument = {
      ...untouched,
      blocks: {
        ...untouched.blocks,
        root: { id: "root", type: "paragraph", props: {}, children: ["note", "ps", "ps2"] },
        ps2: { id: "ps2", type: "pseudocode", props: {}, text: [], children: [] },
      },
    };
    const next = runLintRules(addedEmpty, { phase: "complete", baseline }, pseudocodeExtraLintRules).findings;
    expect(next.find((f) => f.blockId === "ps")!.introduced).toBe(false);
    expect(next.find((f) => f.blockId === "ps2")!.introduced).toBe(true);
  });
});

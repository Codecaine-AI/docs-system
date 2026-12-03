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

    const diffNoChanges = docWithPseudocode(" read config\n write output", { diff: true });
    expect(runLintRules(diffNoChanges, { phase: "complete" }, pseudocodeExtraLintRules).findings.map((f) => f.ruleId)).toEqual([
      "pseudocode.diff-no-changes",
    ]);

    // Line under 80 chars before // with a long comment must pass; line over 80 chars before // must flag.
    const longCommentOnly = docWithPseudocode(
      `  set result to load(path)                                   // ${"x".repeat(60)}`,
    );
    expect(runLintRules(longCommentOnly, { phase: "complete" }, pseudocodeExtraLintRules).findings).toEqual([]);

    const longCodeLine = "  " + "a".repeat(MAX_PSEUDOCODE_CODE_CHARS);
    const widthFindings = runLintRules(docWithPseudocode(longCodeLine), { phase: "complete" }, pseudocodeExtraLintRules).findings;
    expect(widthFindings.map((f) => f.ruleId)).toEqual(["pseudocode.line-width"]);

    const manyLines = Array.from({ length: MAX_PSEUDOCODE_LINES + 2 }, (_, i) => `step ${i + 1}`).join("\n");
    const lenFindings = runLintRules(docWithPseudocode(manyLines), { phase: "complete" }, pseudocodeExtraLintRules).findings;
    expect(lenFindings.map((f) => [f.ruleId, f.evidence])).toEqual([
      ["pseudocode.length", `lines ${MAX_PSEUDOCODE_LINES + 2}`],
    ]);
  });

  test("stable baseline keeps legacy findings non-blocking while flagging newly grown length", () => {
    const baseLines = Array.from({ length: MAX_PSEUDOCODE_LINES + 1 }, (_, i) => `step ${i + 1}`).join("\n");
    const baseline = docWithPseudocode(baseLines);
    const same = docWithPseudocode(baseLines);
    const sameRes = runLintRules(same, { phase: "complete", baseline }, pseudocodeExtraLintRules).findings;
    expect(sameRes).toHaveLength(1);
    expect(sameRes[0]!.introduced).toBe(false);

    const grown = docWithPseudocode(baseLines + "\nstep extra");
    const grownRes = runLintRules(grown, { phase: "complete", baseline }, pseudocodeExtraLintRules).findings;
    expect(grownRes).toHaveLength(1);
    expect(grownRes[0]!.introduced).toBe(true);
  });
});

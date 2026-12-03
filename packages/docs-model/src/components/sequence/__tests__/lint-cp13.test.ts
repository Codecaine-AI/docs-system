import { describe, expect, test } from "bun:test";
import type { DocDocument } from "../../../doc-schema";
import { runLintRules } from "../../../lint/engine";
import { sequenceExtraLintRules } from "../lint";

function docWithSequence(props: Record<string, unknown>): DocDocument {
  return {
    schemaVersion: 1,
    id: "seq-doc",
    title: "Sequence Test",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["seq"] },
      seq: { id: "seq", type: "sequence", props, children: [] },
    },
  };
}

describe("sequence cp13 document lint rules", () => {
  test("passes when src or legacy sequenceId is set", () => {
    const withSrc = docWithSequence({ src: "./assets/sequences/login.sequence.json", title: "Login" });
    expect(runLintRules(withSrc, { phase: "complete" }, sequenceExtraLintRules).findings).toEqual([]);

    const withLegacyId = docWithSequence({ sequenceId: "legacy-seq" });
    expect(runLintRules(withLegacyId, { phase: "complete" }, sequenceExtraLintRules).findings).toEqual([]);
  });

  test("flags sequence block with missing or blank src", () => {
    const empty = docWithSequence({});
    const findings = runLintRules(empty, { phase: "complete" }, sequenceExtraLintRules).findings;
    expect(findings).toHaveLength(1);
    expect(findings[0]!.ruleId).toBe("sequence.src-missing");
    expect(findings[0]!.field).toBe("props.src");
    expect(findings[0]!.evidence).toBe("missing-src");

    const blank = docWithSequence({ src: "   " });
    expect(runLintRules(blank, { phase: "complete" }, sequenceExtraLintRules).findings).toHaveLength(1);
  });

  test("stable baseline keeps legacy missing-src non-blocking across unrelated edits", () => {
    const baseline = docWithSequence({});
    const edited: DocDocument = {
      ...baseline,
      blocks: {
        ...baseline.blocks,
        root: { id: "root", type: "paragraph", props: {}, children: ["note", "seq"] },
        note: { id: "note", type: "paragraph", props: {}, text: [{ insert: "Intro note." }], children: [] },
      },
    };
    const findings = runLintRules(edited, { phase: "complete", baseline }, sequenceExtraLintRules).findings;
    expect(findings).toHaveLength(1);
    expect(findings[0]!.introduced).toBe(false);
  });
});

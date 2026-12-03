import { describe, expect, test } from "bun:test";
import type { DocDocument } from "../../../doc-schema";
import { runLintRules } from "../../../lint/engine";
import { processOutlineExtraLintRules } from "../lint";

function docWithOutline(steps: unknown[]): DocDocument {
  return {
    schemaVersion: 1,
    id: "po-doc",
    title: "Process Outline Test",
    root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["po"] },
      po: { id: "po", type: "process-outline", props: { steps }, children: [] },
    },
  };
}

describe("process-outline cp11 lint rules", () => {
  test("clean nested outline up to depth 4 passes with zero findings", () => {
    const doc = docWithOutline([
      {
        text: "Save Document",
        steps: [
          {
            text: "Validate Input",
            steps: [
              { text: "Check expected hash against disk" },
              {
                text: "If hash mismatches",
                steps: [
                  {
                    text: "Return 409 conflict",
                    steps: [{ text: "Leave doc.json untouched", kind: "note" }],
                  },
                ],
              },
            ],
          },
          { text: "Write canonical JSON atomically" },
        ],
      },
    ]);
    expect(runLintRules(doc, { phase: "complete" }, processOutlineExtraLintRules).findings).toEqual([]);
  });

  test("flags empty steps, manual notation/numbering prefixes, depth > 4, and >22-word steps", () => {
    const doc = docWithOutline([
      {
        text: "Run Pipeline",
        steps: [
          { text: "   " },
          { text: "-> Validate input" },
          { text: "1. Parse payload" },
          { text: "> Note with literal chevron", kind: "note" },
          { text: Array(25).fill("word").join(" ") },
          {
            text: "Level 1",
            steps: [
              {
                text: "Level 2",
                steps: [
                  {
                    text: "Level 3",
                    steps: [
                      {
                        text: "Level 4",
                        steps: [{ text: "Level 5 too deep" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ]);
    const findings = runLintRules(doc, { phase: "complete" }, processOutlineExtraLintRules).findings;
    expect(findings.filter((f) => f.ruleId === "process-outline.empty-step")).toHaveLength(1);
    expect(findings.filter((f) => f.ruleId === "process-outline.notation-prefix")).toHaveLength(3);
    expect(findings.filter((f) => f.ruleId === "process-outline.depth-cap")).toHaveLength(1);
    expect(findings.filter((f) => f.ruleId === "process-outline.step-length")).toHaveLength(1);
  });

  test("stable baseline keys keep legacy outline issues non-blocking across unrelated edits", () => {
    const baseline = docWithOutline([
      {
        text: "Legacy Flow",
        steps: [
          { text: "-> Legacy arrow step" },
          {
            text: "L1",
            steps: [{ text: "L2", steps: [{ text: "L3", steps: [{ text: "L4", steps: [{ text: "L5", steps: [{ text: "L6" }] }] }] }] }],
          },
        ],
      },
    ]);
    // Insert a clean step at index 0 and reduce depth 6 -> 5 (still over cap 4).
    const edited = docWithOutline([
      {
        text: "Legacy Flow",
        steps: [
          { text: "Clean new first step" },
          { text: "-> Legacy arrow step" },
          {
            text: "L1",
            steps: [{ text: "L2", steps: [{ text: "L3", steps: [{ text: "L4", steps: [{ text: "L5" }] }] }] }],
          },
        ],
      },
    ]);
    const findings = runLintRules(edited, { phase: "complete", baseline }, processOutlineExtraLintRules).findings;
    expect(findings.length).toBe(2);
    expect(findings.every((f) => f.introduced === false)).toBe(true);
  });
});

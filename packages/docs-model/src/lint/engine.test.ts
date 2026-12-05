import { describe, expect, spyOn, test } from "bun:test";
import {
  lintDocument,
  lintRules,
  validateLintRules,
  formatLintReport,
  type LintRule,
} from "./index";
import { runLintRules } from "./engine";
import { document, paragraph } from "./fixtures";
import type { DocBlock, DocBlockType } from "../doc-schema";

function srcBlock(type: DocBlockType, src: string): DocBlock {
  return {
    id: `${type}-block`,
    type,
    props: { src },
    children: [],
  };
}

describe("authoring lint engine", () => {
  test("draft findings are advisory; complete new errors block", () => {
    const doc = document(paragraph("p", "New — prose."));
    expect(lintDocument(doc, { phase: "draft" }).blocking).toEqual([]);
    const report = lintDocument(doc, { phase: "complete" });
    expect(report.blocking.map((f) => f.ruleId)).toEqual([
      "writing.no-em-dash",
    ]);
    expect(formatLintReport(report)).toContain("p.text");
    expect(formatLintReport(report)).toContain(
      "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints",
    );
  });
  test.each([
    ["unchanged errors survive regenerated IDs and duplicate additions still block", () => {
      const baseline = document(paragraph("old", "Old — prose."));
      const same = document(paragraph("new", "Old — prose."));
      expect(
        lintDocument(same, { phase: "complete", baseline }).blocking,
      ).toEqual([]);
      const duplicate = document(
        paragraph("new", "Old — prose."),
        paragraph("extra", "Old — prose."),
      );
      const report = lintDocument(duplicate, { phase: "complete", baseline });
      expect(report.blocking).toHaveLength(1);
      expect(report.findings.filter((f) => !f.introduced)).toHaveLength(1);
    }],
    ["a new block with the same problem as an unchanged block is new, wherever it sits", () => {
      const baseline = document(paragraph("old", "Old — prose."));
      const report = lintDocument(
        document(paragraph("added", "Old — prose."), paragraph("old", "Old — prose.")),
        { phase: "complete", baseline },
      );
      expect(report.blocking.map((f) => f.blockId)).toEqual(["added"]);
      expect(report.findings.filter((f) => !f.introduced).map((f) => f.blockId)).toEqual(["old"]);
    }],
    ["changed content does not inherit old errors", () => {
      const baseline = document(paragraph("p", "Old — prose."));
      expect(
        lintDocument(document(paragraph("p", "Different — prose.")), {
          phase: "complete",
          baseline,
        }).blocking,
      ).toHaveLength(1);
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());
  test("warning-only prose never blocks and retains baseline classification", () => {
    const doc = document(paragraph("p", "In order to save, press Save."));
    const report = lintDocument(doc, { phase: "complete", baseline: doc });
    expect(report.blocking).toEqual([]);
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]!.introduced).toBe(false);
  });
  test("catalog rejects duplicate IDs and missing corpus references", () => {
    expect(() => validateLintRules([...lintRules, lintRules[0]!])).toThrow(
      "Duplicate",
    );
    expect(() =>
      validateLintRules([{ ...lintRules[0]!, docsPath: "" }]),
    ).toThrow("Missing corpus");
    expect(new Set(lintRules.map((r) => r.id)).size).toBe(lintRules.length);
    for (const rule of lintRules) {
      expect(rule.docsPath).toMatch(/^10-system-design\//);
      expect(rule.suggestion.length).toBeGreaterThan(0);
      expect(rule.applicability.length).toBeGreaterThan(0);
    }
  });
  test("bare canvas asset src blocks completion and includes the block ID", () => {
    const report = lintDocument(
      document(srcBlock("canvas", "assets/canvases/x.canvas.json")),
      { phase: "complete" },
    );
    const finding = report.blocking.find(
      (item) => item.ruleId === "bundle-relative-src",
    );
    expect(finding?.blockId).toBe("canvas-block");
    expect(finding?.message).toBe(
      "src must be bundle-relative (`./assets/...`) or root-relative; the viewer will not resolve it.",
    );
  });
  test.each(["sequence", "image", "video"] as const)(
    "bare %s asset src blocks completion",
    (type) => {
      const report = lintDocument(
        document(srcBlock(type, `assets/${type}/x`)),
        { phase: "complete" },
      );
      expect(
        report.blocking.filter((item) => item.ruleId === "bundle-relative-src"),
      ).toHaveLength(1);
    },
  );
  test("a bare app-embed poster blocks completion; a bundle-relative one does not", () => {
    const appEmbed = (poster: string): DocBlock => ({ id: "app-block", type: "app-embed", props: { app: "viewer", poster }, children: [] });
    const findings = (poster: string) =>
      lintDocument(document(appEmbed(poster)), { phase: "complete" }).findings.filter((item) => item.ruleId === "bundle-relative-src");
    expect(findings("assets/images/poster.png").map((item) => item.field)).toEqual(["props.poster"]);
    expect(findings("./assets/images/poster.png")).toEqual([]);
  });
  test.each([
    "./assets/canvases/x.canvas.json",
    "10-s/page/assets/canvases/x.canvas.json",
    "https://example.com/x.canvas.json",
  ])("canvas src %s does not produce a bundle-relative-src finding", (src) => {
    const report = lintDocument(document(srcBlock("canvas", src)), {
      phase: "complete",
    });
    expect(
      report.findings.filter((item) => item.ruleId === "bundle-relative-src"),
    ).toEqual([]);
  });
});
test("hidden root metadata is not rendered body prose or an opening paragraph", () => {
  const doc = document();
  doc.blocks.root!.text = [{ insert: "Hidden — root text." }];
  expect(
    lintDocument(doc, { phase: "complete" }).findings.map((f) => f.ruleId),
  ).toEqual(["structure.opening-paragraph"]);
});

test("a rule that throws becomes one warning that never blocks, and every other rule still runs", () => {
  const throwing: LintRule = {
    id: "test.throws", docsPath: "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints", severity: "error", enforcement: ["draft", "complete"],
    audit: { id: "E9", severity: "error" }, applicability: "Always.", exclusions: [], suggestion: "None.",
    check: () => { throw new Error("fixture failure."); },
  };
  const errors = spyOn(console, "error").mockImplementation(() => {});
  try {
    const doc = document(paragraph("p", "New — prose."));
    for (const phase of ["draft", "complete"] as const) {
      const report = runLintRules(doc, { phase }, [throwing, ...lintRules]);
      expect(report.findings.find((f) => f.ruleId === "test.throws")).toMatchObject({
        severity: "warning",
        audit: undefined,
        field: "document",
        message: "The test.throws check failed on this page and was skipped: fixture failure.",
        evidence: "internal error: fixture failure.",
      });
      expect(report.blocking.map((f) => f.ruleId)).toEqual(phase === "complete" ? ["writing.no-em-dash"] : []);
    }
    // The failure is logged once, however often the page is linted.
    expect(errors.mock.calls.filter(([line]) => String(line).includes("test.throws"))).toHaveLength(1);
  } finally {
    errors.mockRestore();
  }
});

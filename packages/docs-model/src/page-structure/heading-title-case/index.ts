import type { DocDocument } from "../../doc-schema";
import type { DocOp } from "../../doc-ops";
import { orderedBlocks } from "../../lint/engine";
import type { LintRule } from "../../lint/types";
import { excludedBlockIds, proseText } from "../../writing/prose";
import { titleCaseViolations, toTitleCase } from "../../writing/title-case";
const docsPath = "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints";
const text = (b: { text?: { insert: string }[] | undefined }) =>
  b.text?.map((s) => s.insert).join("") ?? "";
export const headingTitleCaseRule: LintRule = {
  id: "structure.heading-title-case",
  docsPath,
  severity: "warning",
  enforcement: [],
  applicability: "Document headings",
  exclusions: [
    "Code-marked spans and reference chips",
    "Numbers and words that start with punctuation",
    "Capitalized minor words",
  ],
  suggestion:
    "Use Title Case. Capitalize every major word and the first and last word. Code-mark identifiers.",
  check: (context) => {
    const excluded = excludedBlockIds(context);
    return context.blocks.flatMap((b) => {
      if (b.type !== "heading" || excluded.has(b.id)) return [];
      const words = titleCaseViolations(proseText(b.text));
      return words.length
        ? [
            {
              blockId: b.id,
              field: "text",
              evidence: text(b),
              message: `Heading is not in Title Case: ${words.join(", ")}.`,
            },
          ]
        : [];
    });
  },
};

/** Normalize only new or rewritten headings. An unrelated save must preserve approved text. */
export function headingCaseFixOps(before: DocDocument, after: DocDocument): Extract<DocOp, { type: "updateBlock" }>[] {
  const blocks = orderedBlocks(after);
  const excluded = excludedBlockIds({ document: after, blocks });
  const ops: Extract<DocOp, { type: "updateBlock" }>[] = [];
  for (const block of blocks) {
    if (block.type !== "heading" || !block.text?.length || excluded.has(block.id)) continue;
    const prior = before.blocks[block.id];
    if (prior?.type === "heading" && text(prior) === text(block)) continue;
    // Keep span lengths and word boundaries, so minor words across formatting marks
    // stay lowercase. Code, reference labels and identifiers retain their exact case.
    const masked = block.text.map(span => span.attributes?.code || span.attributes?.reference
      ? "\uFFFC".repeat(span.insert.length) : span.insert).join("");
    const fixed = toTitleCase(masked, { skipIdentifiers: true });
    // Leave rare expanding capitals for manual review instead of shifting rich text marks.
    if (fixed === masked || fixed.length !== masked.length) continue;
    let offset = 0;
    const spans = block.text.map(span => {
      const start = offset;
      offset += span.insert.length;
      if (span.attributes?.code || span.attributes?.reference) return span;
      return { ...span, insert: fixed.slice(start, offset) };
    });
    ops.push({ type: "updateBlock", blockId: block.id, text: spans });
  }
  return ops;
}

import type { LintRule } from "../../lint/types";
import { proseText, sentences, wordCount } from "../../writing/prose";
import { openingBlock } from "../opening-paragraph";
const docsPath = "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints";
const text = (b: { text?: { insert: string }[] | undefined }) =>
  b.text?.map((s) => s.insert).join("") ?? "";
export const openingLengthRule: LintRule = {
  id: "structure.opening-length",
  docsPath,
  severity: "warning",
  enforcement: [],
  applicability: "An opening paragraph over four sentences and 60 words",
  exclusions: [
    "Missing openers, reported by structure.opening-paragraph",
    "Inline code and reference spans",
  ],
  suggestion:
    "Keep the opening to four sentences or 60 words. Move the remaining detail into the body.",
  check: ({ document, blocks }) => {
    const first = openingBlock(document, blocks);
    if (first?.type !== "paragraph") return [];
    const prose = proseText(first.text);
    const count = sentences(prose).length;
    const words = wordCount(prose);
    return count > 4 && words > 60
      ? [
          {
            blockId: first.id,
            field: "text",
            evidence: text(first),
            message: `Opening paragraph has ${count} sentences and ${words} words.`,
          },
        ]
      : [];
  },
};

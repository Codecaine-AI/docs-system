import type { LintRule } from "../../lint/types";
import { authoredProse, wordCount } from "../prose";
const docsPath = "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints";
const exclusions = [
  "Code blocks and their descendants",
  "Inline code and reference spans",
  "Paths, signatures, example literals and Canvas/Sequence payloads",
];
export const denseParagraphRule: LintRule = {
  id: "writing.dense-paragraph",
  docsPath,
  severity: "warning",
  enforcement: [],
  applicability: "Paragraphs over 120 prose words",
  exclusions,
  suggestion:
    "Split the paragraph by topic or move independent facts into a short list.",
  check: (context) =>
    authoredProse(context).flatMap((p) =>
      p.paragraph && wordCount(p.text) > 120
        ? [
            {
              ...(p.blockId !== undefined ? { blockId: p.blockId } : {}),
              field: p.field,
              evidence: p.text,
              message: "Paragraph exceeds 120 words.",
            },
          ]
        : [],
    ),
};

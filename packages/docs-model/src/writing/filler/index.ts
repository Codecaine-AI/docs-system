import type { LintRule } from "../../lint/types";
import { authoredProse } from "../prose";
const docsPath = "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints";
const exclusions = [
  "Code blocks and their descendants",
  "Inline code and reference spans",
  "Paths, signatures, example literals and Canvas/Sequence payloads",
];
export const fillerRule: LintRule = {
  id: "writing.filler",
  docsPath,
  severity: "warning",
  enforcement: [],
  applicability: "Document-authored prose and descriptive metadata",
  exclusions,
  suggestion: "Remove the filler and state the fact directly.",
  check: (context) =>
    authoredProse(context).flatMap((p) =>
      /\b(in order to|due to the fact that|it is important to note that|as mentioned above)\b/i.test(
        p.text,
      )
        ? [
            {
              ...(p.blockId !== undefined ? { blockId: p.blockId } : {}),
              field: p.field,
              evidence: p.text,
              message:
                "Prose contains a filler phrase or assumes reader memory.",
            },
          ]
        : [],
    ),
};

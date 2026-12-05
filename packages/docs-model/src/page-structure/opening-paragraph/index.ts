import type { DocBlock, DocDocument } from "../../doc-schema";
import type { LintRule } from "../../lint/types";
const docsPath = "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints";
const base = {
  docsPath,
  severity: "warning" as const,
  enforcement: [] as const,
  exclusions: ["Schema validity, handled by existing validators"],
};
const text = (b: { text?: { insert: string }[] | undefined }) =>
  b.text?.map((s) => s.insert).join("") ?? "";
/** The first body block after an optional initial H1. */
export function openingBlock(
  document: DocDocument,
  blocks: DocBlock[],
): DocBlock | undefined {
  const body = blocks.filter(
    (b) =>
      b.id !== document.root || b.type !== "paragraph" || !!text(b).trim(),
  );
  return body[0]?.type === "heading" && (body[0].props.level ?? 1) === 1
    ? body[1]
    : body[0];
}
export const openingParagraphRule: LintRule = {
  ...base,
  id: "structure.opening-paragraph",
  audit: { id: "W4", severity: "warning" },
  applicability: "Document body, after an optional initial H1",
  suggestion:
    "Start the body with a nonempty paragraph that explains the page.",
  check: ({ document, blocks }) => {
    const first = openingBlock(document, blocks);
    return first?.type === "paragraph" && text(first).trim()
      ? []
      : [
          {
            ...(first ? { blockId: first.id } : {}),
            field: "body",
            evidence: "missing-opening-paragraph",
            message: "Document body needs an opening paragraph.",
          },
        ];
  },
};

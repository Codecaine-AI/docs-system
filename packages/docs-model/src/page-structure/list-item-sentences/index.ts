import type { LintRule } from "../../lint/types";
import { excludedBlockIds, proseText, sentences } from "../../writing/prose";
const docsPath = "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints";
const text = (b: { text?: { insert: string }[] | undefined }) =>
  b.text?.map((s) => s.insert).join("") ?? "";
export const listItemSentencesRule: LintRule = {
  id: "structure.list-item-sentences",
  docsPath,
  severity: "warning",
  enforcement: [],
  applicability: "Numbered steps over three sentences and other items over two",
  exclusions: [
    "Nested items, which are checked on their own",
    "Inline code and reference spans",
  ],
  suggestion:
    "Use up to three short sentences for a numbered step and two for other items. Move separate ideas to sibling items.",
  check: (context) => {
    const excluded = excludedBlockIds(context);
    return context.blocks.flatMap((b) => {
      if (b.type !== "list-item" || excluded.has(b.id)) return [];
      const count = sentences(proseText(b.text)).length;
      const limit = b.props.ordered === true ? 3 : 2;
      return count > limit
        ? [
            {
              blockId: b.id,
              field: "text",
              evidence: text(b),
              message: `List item has ${count} sentences (max ${limit}).`,
            },
          ]
        : [];
    });
  },
};

import type { DocBlock } from "../../doc-schema";
import type { LintRule, RuleMatch } from "../../lint/types";

function condition(block: DocBlock) {
  const spans = block.text ?? [];
  const text = spans.map((span) => span.insert).join("");
  let remaining = text.indexOf(",");
  if (remaining < 0 || !/^[ \t]+\S/.test(text.slice(remaining + 1))) return;
  const prefix = text.slice(0, remaining).trim();
  if (!/^If[ \t]+\S/.test(prefix) || /[\r\n.!?;:"“”()`]/.test(prefix)) return;

  // Only visible characters before the comma contribute to the emphasis.
  let bold = true;
  for (const { insert, attributes } of spans) {
    if (remaining <= 0) break;
    if (attributes?.code || attributes?.reference || attributes?.link) return;
    if (insert.slice(0, remaining).trim() && !attributes?.bold) bold = false;
    remaining -= insert.length;
  }
  return { blockId: block.id, prefix, bold };
}

export const mixedConditionBoldRule: LintRule = {
  id: "writing.mixed-condition-bold",
  docsPath: "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints",
  severity: "warning",
  enforcement: [],
  applicability: "Simple bullets below a structured table, with an optional lead paragraph and at least one fully bold If condition",
  exclusions: ["Ordered lists, checklists and nested items", "Conditions with code, references or links"],
  suggestion: "Use the same emphasis for each condition. Keep its action beside it.",
  check: ({ document, blocks }) => {
    const matches: RuleMatch[] = [];
    for (const parent of [document.blocks[document.root], ...blocks]) {
      if (!parent) continue;
      const ids = parent.children;
      for (let i = 0; i < ids.length; i++) {
        if (document.blocks[ids[i]!]?.type !== "structured-table") continue;
        let hasBold = false;
        let inconsistent: ReturnType<typeof condition>;
        // A sentence can introduce the choice between the table and its list.
        const start = document.blocks[ids[i + 1]!]?.type === "paragraph" ? i + 2 : i + 1;
        for (let j = start; j < ids.length; j++) {
          const item = document.blocks[ids[j]!];
          if (item?.type !== "list-item" || item.props.ordered || item.props.checked !== undefined || item.children.length) break;
          const found = condition(item);
          if (!found) continue;
          if (found.bold) hasBold = true;
          else inconsistent ??= found;
        }
        if (hasBold && inconsistent) {
          matches.push({
            blockId: inconsistent.blockId,
            field: "text",
            evidence: inconsistent.prefix,
            message: "Only some conditions below this table are fully bold.",
          });
        }
      }
    }
    return matches;
  },
};

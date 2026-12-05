import type { DocBlock, DocDocument } from "../doc-schema";
import type { LintRule, RuleMatch } from "../lint/types";

export const MAX_CONSECUTIVE_PROSE_PARAGRAPHS = 2;
export const MAX_SECTION_PROSE_WORDS = 250;
export const MAX_PAGE_PROSE_WORDS = 900;

function blockPlainText(block: DocBlock | undefined): string {
  if (!block || !Array.isArray(block.text)) return "";
  return block.text.map((s) => s.insert).join("");
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function topLevelChildren(doc: DocDocument): DocBlock[] {
  const root = doc.blocks[doc.root];
  if (!root || !Array.isArray(root.children)) return [];
  return root.children
    .map((id) => doc.blocks[id])
    .filter((b): b is DocBlock => b !== undefined);
}

/** Flags 3+ consecutive prose paragraphs without a heading, list, table, or diagram. */
export const wallOfTextRule: LintRule = {
  id: "page.wall-of-text",
  docsPath: "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints",
  severity: "warning",
  enforcement: [],
  applicability: "Top-level prose paragraph runs.",
  exclusions: ["Empty paragraphs"],
  suggestion: "Break 3+ consecutive paragraphs with a heading, bullet list, table, or diagram.",
  check: ({ document }) => {
    const matches: RuleMatch[] = [];
    let run = 0;
    for (const block of topLevelChildren(document)) {
      if (block.type === "paragraph" && wordCount(blockPlainText(block)) > 0) {
        run++;
        if (run > MAX_CONSECUTIVE_PROSE_PARAGRAPHS) {
          matches.push({
            blockId: block.id,
            field: "text",
            evidence: `${run} consecutive prose paragraphs`,
            message: `${run} prose paragraphs in a row (max ${MAX_CONSECUTIVE_PROSE_PARAGRAPHS}). Break the wall of text with a heading, list, table, or diagram.`,
          });
        }
      } else {
        run = 0;
      }
    }
    return matches;
  },
};

/** Flags a section whose prose paragraphs exceed MAX_SECTION_PROSE_WORDS. */
export const sectionProseRule: LintRule = {
  id: "page.section-prose",
  docsPath: "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints",
  severity: "warning",
  enforcement: [],
  applicability: "Prose words per heading section.",
  exclusions: ["Structured blocks and code"],
  suggestion: "Trim prose or move structured details into a table, list, or diagram.",
  check: ({ document }) => {
    const matches: RuleMatch[] = [];
    let sectionId = document.root;
    let sectionTitle = document.title || "Opening";
    let words = 0;
    let lastProseId: string | undefined;

    const flush = () => {
      if (words > MAX_SECTION_PROSE_WORDS) {
        matches.push({
          blockId: lastProseId ?? sectionId,
          field: "text",
          evidence: `${words} words in section "${sectionTitle}"`,
          message: `Section "${sectionTitle}" has ${words} prose words (max ${MAX_SECTION_PROSE_WORDS}).`,
        });
      }
    };

    for (const block of topLevelChildren(document)) {
      if (block.type === "heading") {
        flush();
        sectionId = block.id;
        sectionTitle = blockPlainText(block).trim() || block.id;
        words = 0;
        lastProseId = undefined;
      } else if (block.type === "paragraph") {
        const w = wordCount(blockPlainText(block));
        if (w > 0) {
          words += w;
          lastProseId = block.id;
        }
      }
    }
    flush();
    return matches;
  },
};

/** Flags a page whose total prose words exceed MAX_PAGE_PROSE_WORDS. */
export const totalProseRule: LintRule = {
  id: "page.total-prose",
  docsPath: "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints",
  severity: "warning",
  enforcement: [],
  applicability: "Total prose words across a page.",
  exclusions: ["Structured blocks and code"],
  suggestion: "Split the page or convert prose into structured blocks.",
  check: ({ document }) => {
    let words = 0;
    for (const block of Object.values(document.blocks)) {
      if (block.type === "paragraph") {
        words += wordCount(blockPlainText(block));
      }
    }
    if (words <= MAX_PAGE_PROSE_WORDS) return [];
    return [
      {
        blockId: document.root,
        field: "text",
        evidence: `${words} prose words on page`,
        message: `Page has ${words} prose words (max ${MAX_PAGE_PROSE_WORDS}).`,
      },
    ];
  },
};

export const pageDensityRules: readonly LintRule[] = [
  wallOfTextRule,
  sectionProseRule,
  totalProseRule,
];

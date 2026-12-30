import type { DocBlock, DocDocument } from "../doc-schema";
import type { LintRule, RuleMatch } from "../lint/types";
import { authoredProse, proseText, wordCount } from "../writing/prose";

const MAX_RUN_WORDS = 120;
export const MAX_CONSECUTIVE_PROSE_PARAGRAPHS = 2;
export const MAX_SECTION_PROSE_WORDS = 250;
export const MAX_PAGE_PROSE_WORDS = 800;

function blockPlainText(block: DocBlock | undefined): string {
  if (!block || !Array.isArray(block.text)) return "";
  return block.text.map((s) => s.insert).join("");
}

function paragraphWords(block: DocBlock): number {
  if (block.type !== "paragraph") return 0;
  // Navigation rows can contain several links separated by punctuation.
  const spans = block.text ?? [];
  if (spans.some((s) => s.attributes?.link || s.attributes?.reference) &&
      !spans.some((s) => !s.attributes?.link && !s.attributes?.reference && /[\p{L}\p{N}]/u.test(s.insert))) return 0;
  return wordCount(proseText(spans, { referencesAsText: true }));
}

function topLevelChildren(doc: DocDocument): DocBlock[] {
  const root = doc.blocks[doc.root];
  if (!root || !Array.isArray(root.children)) return [];
  return root.children
    .map((id) => doc.blocks[id])
    .filter((b): b is DocBlock => b !== undefined);
}

/** Flags long runs of three or more prose paragraphs. */
export const wallOfTextRule: LintRule = {
  id: "page.wall-of-text",
  docsPath: "10-system-design/10-doc-standards/60-lints-and-checks/20-writing-lints",
  severity: "warning",
  enforcement: [],
  applicability: "Top-level prose paragraph runs.",
  exclusions: ["Empty and link-only paragraphs"],
  suggestion: "Break runs of 3+ paragraphs over 120 words with a heading, bullet list, table, or diagram.",
  check: ({ document }) => {
    const matches: RuleMatch[] = [];
    let run = 0;
    let words = 0;
    for (const block of topLevelChildren(document)) {
      const count = paragraphWords(block);
      if (count > 0) {
        words += count;
        run++;
        if (run > MAX_CONSECUTIVE_PROSE_PARAGRAPHS && words > MAX_RUN_WORDS) {
          matches.push({
            blockId: block.id,
            field: "text",
            // Editing one word inside an existing run does not introduce another wall.
            evidence: `${run} consecutive prose paragraphs over ${MAX_RUN_WORDS} words`,
            message: `${run} prose paragraphs in a row total ${words} words (max ${MAX_RUN_WORDS}). Break the wall of text with a heading, list, table, or diagram.`,
          });
        }
      } else {
        run = 0;
        words = 0;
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
  exclusions: ["Code, embedded payloads, page metadata and image alt text"],
  suggestion: "Trim the page or move supporting detail to a child page.",
  check: (context) => {
    const { document } = context;
    // The lint engine visits each reachable block once. Read only authored fields.
    let words = 0;
    for (const field of authoredProse(context, { referencesAsText: true })) {
      if (field.blockId === undefined || field.field.endsWith(".alt")) continue;
      words += wordCount(field.text);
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

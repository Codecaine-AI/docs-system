import { deltaToPlainTextInline } from "../../delta-markdown";
import { codeDisplayText } from "../../layout/code-line-width";
import type { LintRule } from "../../lint/types";
import { readCodeAnnotations } from "./state";

const DOCS_PATH = "10-system-design/40-block-vocabulary/30-code/10-code-block";

/**
 * A code block with no language renders as plain text with no language label
 * (docs-viewer components/code/highlight.ts resolves no grammar), so a reader
 * cannot tell what the listing is and gets no syntax colors.
 */
const codeLanguageRule: LintRule = {
  id: "code.language",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Each code block's props.language.",
  exclusions: ["A block whose language is set to any value, such as text for plain output"],
  suggestion: "Set props.language to the file's language, such as typescript, toml or json. For plain output, set it to text.",
  check({ blocks }) {
    return blocks.flatMap((block) => {
      if (block.type !== "code") return [];
      const language = block.props.language;
      if (typeof language === "string" && language.trim()) return [];
      return [{
        blockId: block.id,
        field: "props.language",
        evidence: deltaToPlainTextInline(block.text).split("\n")[0]?.slice(0, 80) ?? "",
        message: "This code block has no language, so the page shows it as plain text with no language label.",
      }];
    });
  },
};

/** The 1-indexed lines a `lines` key covers in a listing of `lineCount` lines: the viewer's expandLineRange rule. */
function coveredLines(lines: string, lineCount: number): number[] {
  const covered: number[] = [];
  for (const part of lines.split(",")) {
    const match = part.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/);
    if (!match) continue;
    const start = Number(match[1]);
    const end = match[2] ? Number(match[2]) : start;
    for (let line = Math.max(1, Math.min(start, end)); line <= Math.min(lineCount, Math.max(start, end)); line += 1) covered.push(line);
  }
  return covered;
}

/**
 * An annotation whose `lines` key does not parse, or reaches past the last
 * line, points its note at lines the listing does not show. The viewer draws
 * no bracket for the missing lines, so the reader cannot pair the note.
 */
const codeAnnotationRangeRule: LintRule = {
  id: "code.annotation-range",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "The lines key of each annotation on a code block, against the block's line count.",
  exclusions: [],
  suggestion: "Count lines from 1 in the listing as written, and give each note the range of the lines it discusses, such as \"4\" or \"4-9\".",
  check({ blocks }) {
    return blocks.flatMap((block) => {
      if (block.type !== "code") return [];
      // Count the lines the viewer shows: it pretty-prints one-line JSON before it numbers lines.
      const language = typeof block.props.language === "string" ? block.props.language : undefined;
      const lineCount = codeDisplayText(deltaToPlainTextInline(block.text), language).split("\n").length;
      return readCodeAnnotations(block).flatMap((annotation, index) => {
        const covered = coveredLines(annotation.lines, lineCount);
        const parts = annotation.lines.split(",").map((part) => part.trim().match(/^(\d+)(?:\s*[-–]\s*(\d+))?$/));
        const highest = Math.max(0, ...parts.flatMap((match) => (match ? [Number(match[1]), Number(match[2] ?? match[1])] : [])));
        const problem = parts.some((match) => !match)
          ? `has a part that is not a line number or a range`
          : highest > lineCount
            ? `reaches line ${highest}, but the listing has ${lineCount} line${lineCount === 1 ? "" : "s"}`
            : covered.length === 0
              ? "covers no line"
              : null;
        if (!problem) return [];
        return [{
          blockId: block.id,
          field: `props.annotations[${index}].lines`,
          evidence: annotation.lines,
          message: `The note on lines "${annotation.lines}" ${problem}, so the reader cannot pair it with its code.`,
        }];
      });
    });
  },
};

export const codeLintRules: LintRule[] = [codeLanguageRule, codeAnnotationRangeRule];

/** Calibrated from 50 real corpus code blocks: p50=3, p90=16, p95=18, max=50 lines. */
export const MAX_CODE_LINES = 60;

const FENCE_ALLOWED_LANGUAGES = new Set(["markdown", "md", "mdx", "gfm"]);

/** An empty code block renders a blank code frame with nothing for the reader to inspect. */
export const codeEmptyRule: LintRule = {
  id: "code.empty",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Each code block's body text.",
  exclusions: [],
  suggestion: "Add the code listing or remove the empty code block.",
  check({ blocks }) {
    return blocks.flatMap((block) => {
      if (block.type !== "code") return [];
      const raw = deltaToPlainTextInline(block.text);
      if (raw.trim().length > 0) return [];
      return [{
        blockId: block.id,
        field: "text",
        evidence: "empty",
        message: "Code block is empty. Add the code listing or remove the block.",
      }];
    });
  },
};

/**
 * Wrapping a code block's body in literal triple-backtick fences paints stray backticks inside
 * the rendered code panel instead of syntax-highlighted code.
 */
export const codeFencedBodyRule: LintRule = {
  id: "code.fenced-body",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Non-markdown code blocks whose body starts and ends with triple-backtick fences.",
  exclusions: ["Code blocks whose language is markdown, md, or mdx"],
  suggestion: "Remove the outer ``` fences from the code block body and put the language in props.language.",
  check({ blocks }) {
    return blocks.flatMap((block) => {
      if (block.type !== "code") return [];
      const language = typeof block.props.language === "string" ? block.props.language.trim().toLowerCase() : "";
      if (FENCE_ALLOWED_LANGUAGES.has(language)) return [];
      const lines = deltaToPlainTextInline(block.text)
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (lines.length < 2) return [];
      const first = lines[0]!;
      const last = lines[lines.length - 1]!;
      if (!first.startsWith("```") || !/^```+$/.test(last)) return [];
      return [{
        blockId: block.id,
        field: "text",
        evidence: "fenced",
        message: "Code block body is wrapped in literal ``` fences. Remove the fences and set props.language instead.",
      }];
    });
  },
};

/** A code annotation with an empty note draws a bracket with no explanation beside the listing. */
export const codeAnnotationNoteRule: LintRule = {
  id: "code.annotation-note",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "The note text of each annotation on a code block.",
  exclusions: [],
  suggestion: "Write a concise note explaining why the annotated lines matter, or remove the annotation.",
  check({ blocks }) {
    return blocks.flatMap((block) => {
      if (block.type !== "code") return [];
      return readCodeAnnotations(block).flatMap((annotation, index) => {
        if (annotation.note.trim().length > 0) return [];
        return [{
          blockId: block.id,
          field: `props.annotations[${index}].note`,
          evidence: annotation.lines.trim() || "blank",
          message: `The annotation on lines "${annotation.lines}" has an empty note. Add an explanation or remove it.`,
        }];
      });
    });
  },
};

/** Advisory check for oversized code listings that bury the relevant lines. */
export const codeLengthRule: LintRule = {
  id: "code.length",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Code blocks longer than 60 rendered lines.",
  exclusions: [],
  suggestion: "Trim the listing to the relevant lines and mark omitted sections with a comment such as // ...",
  check({ blocks }) {
    return blocks.flatMap((block) => {
      if (block.type !== "code") return [];
      const raw = deltaToPlainTextInline(block.text);
      if (!raw.trim()) return [];
      const language = typeof block.props.language === "string" ? block.props.language : undefined;
      const lineCount = codeDisplayText(raw, language).split("\n").length;
      if (lineCount <= MAX_CODE_LINES) return [];
      return [{
        blockId: block.id,
        field: "text",
        evidence: "over cap",
        message: `Code block has ${lineCount} lines (advisory max ${MAX_CODE_LINES}). Trim to the key lines and mark omissions with // ...`,
      }];
    });
  },
};

/** Additional cp7 code block rules gated or advised through docs-mcp. */
export const codeExtraLintRules: readonly LintRule[] = [
  codeEmptyRule,
  codeFencedBodyRule,
  codeAnnotationNoteRule,
  codeLengthRule,
];

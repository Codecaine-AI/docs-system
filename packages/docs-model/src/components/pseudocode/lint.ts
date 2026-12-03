import type { LintRule, RuleMatch } from "../../lint/types";
import { isDiff, readPseudocodeLines } from "./lib";

/**
 * Source-language syntax that a pseudocode line spells out in words instead, each with the words to use.
 * A `->` arrow, a call and `.field` access stay: the viewer highlights them as pseudocode.
 */
const CODE_SYNTAX: readonly { pattern: RegExp; label: string; words: string }[] = [
  { pattern: /[=!]==?/, label: "==, ===, != or !==", words: "equals or does not equal" },
  { pattern: /&&|\|\|/, label: "&& or ||", words: "and or or" },
  { pattern: /\?\?/, label: "??", words: "\"or 0 when the value is missing\"" },
  { pattern: /\?\./, label: "?.", words: "\"if there is one\"" },
  { pattern: /[+\-*/]=|\+\+/, label: "+=, -= or ++", words: "\"add 1 to the count\"" },
  { pattern: /\{\s*[A-Za-z_]\w*\s*:/, label: "an object literal", words: "\"a span with the text and the code attribute\"" },
  { pattern: /[\w\]]\[[^\]\s][^\]]*\]/, label: "an index such as [0] or [part.name]", words: "\"the first capture group\" or \"the count for part.name in byName\"" },
  { pattern: /;\s*$/, label: "a trailing ;", words: "the step alone" },
];

/** A line with its double-quoted strings and its trailing `//` comment removed, so only code is checked. Strings have no escapes, as in the viewer. */
function pseudocodeCodePart(line: string): string {
  let out = "";
  let inString = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (char === '"') { inString = !inString; out += " "; continue; }
    if (inString) { out += " "; continue; }
    if (char === "/" && line[index + 1] === "/" && line[index - 1] !== ":") break;
    out += char;
  }
  return out;
}

/** The labels of the source-language syntax that one pseudocode line uses, outside its strings and comment. */
function pseudocodeSyntaxIn(line: string): string[] {
  const code = pseudocodeCodePart(line);
  return CODE_SYNTAX.filter((s) => s.pattern.test(code)).map((s) => s.label);
}

/**
 * Pseudocode explains logic without the noise of real syntax, so a reader who does not know the source
 * language can follow it. Quality climb round 0 (pseudocode lane): all 4 judges scored plain-language
 * abstraction near 7, because writers copied `?? 0`, `?.`, `===`, `+= 1` and object literals from the source.
 */
export const pseudocodeCodeSyntaxRule: LintRule = {
  id: "pseudocode.code-syntax",
  docsPath: "10-system-design/40-block-vocabulary/20-code/20-pseudocode",
  severity: "warning",
  enforcement: [],
  applicability: "Each line of a pseudocode block, outside its double-quoted strings and its trailing // comment.",
  exclusions: ["Text inside a double-quoted string or a // comment", "Calls, -> arrows and .field access, which the viewer highlights"],
  suggestion: "Say the step in plain words: equals and does not equal for === and !==, and and or for && and ||, \"or 0 when the value is missing\" for ??, and \"add 1 to\" for += 1. Name a field or a list in words, not as an object literal or an index such as [0] or [part.name].",
  check({ blocks }) {
    return blocks.flatMap((block) => {
      if (block.type !== "pseudocode") return [];
      // One finding per line, with the line's text as its evidence: the baseline matches each line on its own, so a
      // task that adds a flagged line to a block that already has some still fails docs_check.
      return readPseudocodeLines(block).flatMap(({ text: line }, index) => {
        const found = pseudocodeSyntaxIn(line);
        if (found.length === 0) return [];
        const fixes = CODE_SYNTAX.filter((s) => found.includes(s.label)).map((s) => `Write ${s.label} as ${s.words}.`).join(" ");
        return [{
          blockId: block.id,
          field: "text",
          evidence: line.trim(),
          message: `Line ${index + 1} uses source-language syntax, so a reader must know the source language to follow the step. ${fixes}`,
        }];
      });
    });
  },
};

const PSEUDOCODE_DOCS_PATH = "10-system-design/40-block-vocabulary/20-code/20-pseudocode";

/** Advisory max character width for the code portion of one pseudocode line (before trailing // comment). */
export const MAX_PSEUDOCODE_CODE_CHARS = 80;
/** Advisory max line count for a pseudocode block before recommending splitting. */
export const MAX_PSEUDOCODE_LINES = 45;

export const pseudocodeEmptyRule: LintRule = {
  id: "pseudocode.empty",
  docsPath: PSEUDOCODE_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Every Pseudocode block in a document.",
  exclusions: [],
  suggestion: "Add the algorithm steps to the pseudocode block or remove the empty block.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "pseudocode") continue;
      const lines = readPseudocodeLines(block);
      const hasContent = lines.some((l) => l.text.trim().length > 0);
      if (!hasContent) {
        matches.push({
          blockId: block.id,
          field: "text",
          evidence: "empty",
          message: "Pseudocode block is empty. Add algorithm steps or remove the block.",
        });
      }
    }
    return matches;
  },
};

export const pseudocodeFencedBodyRule: LintRule = {
  id: "pseudocode.fenced-body",
  docsPath: PSEUDOCODE_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Every Pseudocode block in a document.",
  exclusions: ["Lines that merely mention backticks as algorithm content (such as a markdown parser step)"],
  suggestion: "Remove outer markdown code fences (``` or ~~~) from the pseudocode block body.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "pseudocode") continue;
      const lines = readPseudocodeLines(block);
      const nonEmpty = lines.map((l) => l.text.trim()).filter((t) => t.length > 0);
      if (nonEmpty.length < 2) continue;
      const openMatch = /^(```+|~~~+)[\w+-]*$/.exec(nonEmpty[0]!);
      if (!openMatch) continue;
      const fenceChar = openMatch[1]![0]!;
      const fenceLen = openMatch[1]!.length;
      const closeRe = new RegExp(`^\\${fenceChar}{${fenceLen},}$`);
      if (closeRe.test(nonEmpty[nonEmpty.length - 1]!)) {
        matches.push({
          blockId: block.id,
          field: "text",
          evidence: "fenced",
          message: "Pseudocode block body is wrapped in outer markdown fences. Store plain pseudocode lines without fences.",
        });
      }
    }
    return matches;
  },
};

export const pseudocodeDiffNoChangesRule: LintRule = {
  id: "pseudocode.diff-no-changes",
  docsPath: PSEUDOCODE_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Pseudocode blocks with props.diff set to true.",
  exclusions: ["Empty pseudocode blocks (covered by pseudocode.empty)"],
  suggestion: "Prefix changed lines with + or - markers, or set diff to false when showing a plain algorithm.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "pseudocode" || !isDiff(block)) continue;
      const lines = readPseudocodeLines(block);
      if (!lines.some((l) => l.text.trim().length > 0)) continue;
      const hasChange = lines.some((l) => l.marker === "+" || l.marker === "-");
      if (!hasChange) {
        matches.push({
          blockId: block.id,
          field: "props.diff",
          evidence: "diff-no-changes",
          message: "Pseudocode block sets diff: true but marks no lines with + or -. Mark added or removed lines, or set diff to false.",
        });
      }
    }
    return matches;
  },
};

export const pseudocodeLineWidthRule: LintRule = {
  id: "pseudocode.line-width",
  docsPath: PSEUDOCODE_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory line-width check on the code portion (before //) of each pseudocode line.",
  exclusions: ["Trailing // comments (rendered in their own aligned column)"],
  suggestion: `Keep the code part of each pseudocode line to ${MAX_PSEUDOCODE_CODE_CHARS} characters or fewer so it scans cleanly without wrapping.`,
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "pseudocode") continue;
      readPseudocodeLines(block).forEach(({ text: line }, index) => {
        const width = pseudocodeCodePart(line).trimEnd().length;
        if (width > MAX_PSEUDOCODE_CODE_CHARS) {
          matches.push({
            blockId: block.id,
            field: "text",
            evidence: line.trim(),
            message: `Pseudocode line ${index + 1} is ${width} characters before its comment (recommended max ${MAX_PSEUDOCODE_CODE_CHARS}). Shorten or split the step.`,
          });
        }
      });
    }
    return matches;
  },
};

export const pseudocodeLengthRule: LintRule = {
  id: "pseudocode.length",
  docsPath: PSEUDOCODE_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory length check on non-empty lines of Pseudocode blocks.",
  exclusions: ["Blank spacer lines"],
  suggestion: `Keep a pseudocode block to ${MAX_PSEUDOCODE_LINES} non-empty lines or fewer, or split long algorithms into focused phases.`,
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "pseudocode") continue;
      const nonEmptyCount = readPseudocodeLines(block).filter((l) => l.text.trim().length > 0).length;
      if (nonEmptyCount > MAX_PSEUDOCODE_LINES) {
        matches.push({
          blockId: block.id,
          field: "text",
          evidence: `lines ${nonEmptyCount}`,
          message: `Pseudocode block has ${nonEmptyCount} non-empty lines (recommended max ${MAX_PSEUDOCODE_LINES}). Split the block into phases.`,
        });
      }
    }
    return matches;
  },
};

export const pseudocodeExtraLintRules: readonly LintRule[] = [
  pseudocodeEmptyRule,
  pseudocodeFencedBodyRule,
  pseudocodeDiffNoChangesRule,
  pseudocodeLineWidthRule,
  pseudocodeLengthRule,
];

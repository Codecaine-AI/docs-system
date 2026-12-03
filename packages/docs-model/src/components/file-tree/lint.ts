import type { DocBlock } from "../../doc-schema";
import type { LintRule, RuleMatch } from "../../lint/types";

const DOCS_PATH = "10-system-design/40-block-vocabulary/30-trees-and-paths/10-file-tree";

/** Calibrated from 109 real corpus notes across 14 trees: p50=7, p90=12, p95=16 words. */
export const MAX_FILE_TREE_NOTE_WORDS = 18;

interface RawEntry {
  path: string;
  note?: string;
  change?: string;
  from?: string;
}

function treeBlocks(blocks: readonly DocBlock[]): DocBlock[] {
  return blocks.filter((b) => b.type === "file-tree" || b.type === "file-explorer");
}

function rawEntries(block: DocBlock): RawEntry[] {
  const raw = block.props.entries;
  if (!Array.isArray(raw)) return [];
  const out: RawEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    out.push({
      path: typeof rec.path === "string" ? rec.path : "",
      ...(typeof rec.note === "string" ? { note: rec.note } : {}),
      ...(typeof rec.change === "string" ? { change: rec.change } : {}),
      ...(typeof rec.from === "string" ? { from: rec.from } : {}),
    });
  }
  return out;
}

export function isValidListedPath(path: string): boolean {
  if (!path || path.trim().length === 0 || path !== path.trim()) return false;
  if (
    path.startsWith("./") ||
    path.startsWith("/") ||
    /^[A-Za-z]:/.test(path) ||
    path.includes("//") ||
    path.includes("\\")
  ) {
    return false;
  }
  const withoutTrailing = path.endsWith("/") ? path.slice(0, -1) : path;
  if (!withoutTrailing) return false;
  const segments = withoutTrailing.split("/");
  return segments.every((seg) => seg.length > 0 && seg === seg.trim() && seg !== "." && seg !== "..");
}

function wordCount(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export const fileTreeEmptyEntriesRule: LintRule = {
  id: "file-tree.empty-entries",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "File Tree and File Explorer blocks with zero entries.",
  exclusions: [],
  suggestion: "Add at least one listed path entry or remove the empty tree block.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of treeBlocks(blocks)) {
      if (rawEntries(block).length === 0) {
        matches.push({
          blockId: block.id,
          field: "props.entries",
          evidence: "empty",
          message: "Tree block has no entries. Add at least one path or remove the block.",
        });
      }
    }
    return matches;
  },
};

export const fileTreePathFormatRule: LintRule = {
  id: "file-tree.path-format",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Listed entry paths in File Tree and File Explorer blocks.",
  exclusions: [],
  suggestion: "Use clean repo-relative /-separated paths with no leading ./, leading /, //, \\, or dot segments.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of treeBlocks(blocks)) {
      const seen = new Set<string>();
      rawEntries(block).forEach((entry, index) => {
        if (isValidListedPath(entry.path)) return;
        const evidence = entry.path || "(empty)";
        if (seen.has(evidence)) return;
        seen.add(evidence);
        matches.push({
          blockId: block.id,
          field: `props.entries[${index}].path`,
          evidence,
          message: `Listed path "${evidence}" is malformed. Use a clean repo-relative path with no leading ./, /, //, or dot segments.`,
        });
      });
    }
    return matches;
  },
};

export const fileTreeDuplicatePathRule: LintRule = {
  id: "file-tree.duplicate-path",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Duplicate path entries inside one File Tree or File Explorer block.",
  exclusions: [],
  suggestion: "Keep each path unique within a tree block.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of treeBlocks(blocks)) {
      const seen = new Set<string>();
      const reported = new Set<string>();
      rawEntries(block).forEach((entry, index) => {
        const key = entry.path.trim().replace(/\/+$/, "");
        if (!key) return;
        if (seen.has(key)) {
          if (reported.has(key)) return;
          reported.add(key);
          matches.push({
            blockId: block.id,
            field: `props.entries[${index}].path`,
            evidence: key,
            message: `Path "${entry.path}" collides with another entry for "${key}". Remove the duplicate entry.`,
          });
          return;
        }
        seen.add(key);
      });
    }
    return matches;
  },
};

export const fileTreeRenameFromRule: LintRule = {
  id: "file-tree.rename-from",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Consistency between change=\"renamed\" and the previous path in props.entries[].from.",
  exclusions: [],
  suggestion: "Set a valid repo-relative from path when change is renamed, and omit from otherwise.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of treeBlocks(blocks)) {
      const seen = new Set<string>();
      rawEntries(block).forEach((entry, index) => {
        const hasFrom = typeof entry.from === "string" && entry.from.trim().length > 0;
        const isRenamed = entry.change === "renamed";
        if (isRenamed && !hasFrom) {
          const ev = `missing-from:${entry.path}`;
          if (seen.has(ev)) return;
          seen.add(ev);
          matches.push({
            blockId: block.id,
            field: `props.entries[${index}].from`,
            evidence: ev,
            message: `Renamed entry "${entry.path}" is missing its previous path in from.`,
          });
        } else if (isRenamed && hasFrom && !isValidListedPath(entry.from!)) {
          const ev = `bad-from:${entry.path}<-${entry.from}`;
          if (seen.has(ev)) return;
          seen.add(ev);
          matches.push({
            blockId: block.id,
            field: `props.entries[${index}].from`,
            evidence: ev,
            message: `Previous path "${entry.from}" on renamed entry "${entry.path}" is malformed.`,
          });
        } else if (!isRenamed && hasFrom) {
          const ev = `unexpected-from:${entry.path}`;
          if (seen.has(ev)) return;
          seen.add(ev);
          matches.push({
            blockId: block.id,
            field: `props.entries[${index}].from`,
            evidence: ev,
            message: `Entry "${entry.path}" sets from without change="renamed". Remove from or set change to renamed.`,
          });
        }
      });
    }
    return matches;
  },
};

export const fileTreeNoteLengthRule: LintRule = {
  id: "file-tree.note-length",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory check for entry notes over 18 words in File Tree and File Explorer blocks.",
  exclusions: [],
  suggestion: `Keep each tree entry note to ${MAX_FILE_TREE_NOTE_WORDS} words or fewer (aim for about 10 words).`,
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of treeBlocks(blocks)) {
      const seen = new Set<string>();
      rawEntries(block).forEach((entry, index) => {
        if (!entry.note) return;
        const words = wordCount(entry.note);
        if (words <= MAX_FILE_TREE_NOTE_WORDS) return;
        const ev = entry.path || `entry-${index}`;
        if (seen.has(ev)) return;
        seen.add(ev);
        matches.push({
          blockId: block.id,
          field: `props.entries[${index}].note`,
          evidence: ev,
          message: `Note on "${entry.path}" has ${words} words (advisory max ${MAX_FILE_TREE_NOTE_WORDS}). Shorten to one concise role phrase.`,
        });
      });
    }
    return matches;
  },
};

export const fileTreeLintRules: readonly LintRule[] = [
  fileTreeEmptyEntriesRule,
  fileTreePathFormatRule,
  fileTreeDuplicatePathRule,
  fileTreeRenameFromRule,
  fileTreeNoteLengthRule,
];

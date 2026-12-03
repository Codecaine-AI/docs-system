import type { LintRule, RuleMatch } from "../../lint/types";

const FILE_EXPLORER_DOCS_PATH = "10-system-design/40-block-vocabulary/30-trees-and-paths/20-file-explorer";

const PATH_PREFIX_RE = /^(?:\/|~\/|\.\.?\/|[a-zA-Z]:\\)/;
const MULTI_SLASH_PATH_RE = /^[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+){2,}\/?$/;
const DOTTED_SEGMENT_PATH_RE = /^[a-z0-9._-]+\/[a-z0-9._-]*\.[a-z0-9]{1,6}$/;
const KNOWN_ROOT_PREFIX_RE = /^(?:src|packages|apps|docs|scripts|lib|server|app|web|e2e|themes)\/[a-zA-Z0-9._-]+\/?$/;

/**
 * True when a file-explorer title is a raw filesystem or repo folder path instead of a short
 * human description of what the files are (for example "/Users/Ford/workspace" or "codecaine/core/docs-system").
 * Allows slash labels such as "read/write", "before/after", and "UI/UX".
 */
export function isFileExplorerPathTitle(title: string): boolean {
  const trimmed = title.trim();
  if (!trimmed || /\s/.test(trimmed)) return false;
  if (trimmed.includes("\\") || PATH_PREFIX_RE.test(trimmed)) return true;
  if (MULTI_SLASH_PATH_RE.test(trimmed)) return true;
  if (DOTTED_SEGMENT_PATH_RE.test(trimmed)) return true;
  return KNOWN_ROOT_PREFIX_RE.test(trimmed);
}

export const fileExplorerTitleIsPathRule: LintRule = {
  id: "file-explorer.title-is-path",
  docsPath: FILE_EXPLORER_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "The optional title prop of every file-explorer block.",
  exclusions: ["Human titles describing what the files are, such as 'File-tree refactor slice' or 'API/CLI changes'"],
  suggestion: "Set props.title to what the files are (such as 'File-tree refactor slice'), never the root folder path.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "file-explorer") continue;
      const title = typeof block.props.title === "string" ? block.props.title.trim() : "";
      if (!title) continue;
      if (isFileExplorerPathTitle(title)) {
        matches.push({
          blockId: block.id,
          field: "props.title",
          evidence: title,
          message: `File explorer title "${title}" is a folder path. Name what the files are instead (for example "File-tree refactor slice").`,
        });
      }
    }
    return matches;
  },
};

export const fileExplorerLintRules: readonly LintRule[] = [
  fileExplorerTitleIsPathRule,
];

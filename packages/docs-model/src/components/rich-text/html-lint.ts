import type { DocBlock } from "../../doc-schema";
import type { LintRule, RuleMatch } from "../../lint/types";

const DOCS_PATH = "10-system-design/40-block-vocabulary/10-text-and-media/10-rich-text/18-html";

/** Calibrated from corpus HTML blocks (median 27 words; interactive multi-tab diagrams can be larger). */
export const MAX_HTML_VISIBLE_WORDS = 350;

function htmlBlocks(blocks: readonly DocBlock[]): DocBlock[] {
  return blocks.filter((b) => b.type === "html");
}

/**
 * Find external subresource URLs that the viewer sandbox and headless Chromium abort:
 * remote src/href on media/script/stylesheet tags and CSS url()/@import fetches.
 * Anchor links (<a href="https://...">) are intentionally allowed.
 */
export function findExternalSubresources(html: string): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const record = (url: string) => {
    const clean = url.trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    found.push(clean);
  };

  // Subresource tags with src= or href= (never <a>).
  const tagAttrRe =
    /<(img|script|link|iframe|video|audio|source|embed|object)\b[^>]*\b(?:src|href)\s*=\s*(?:"((?:https?:)?\/\/[^"]+)"|'((?:https?:)?\/\/[^']+)')/gi;
  for (const match of html.matchAll(tagAttrRe)) {
    const url = match[2] ?? match[3];
    if (url) record(url);
  }

  // CSS @import "https://..." or url("https://...")
  const cssUrlRe = /url\(\s*["']?((?:https?:)?\/\/[^"')]+)["']?\s*\)/gi;
  for (const match of html.matchAll(cssUrlRe)) {
    if (match[1]) record(match[1]);
  }
  const cssImportRe = /@import\s+["']((?:https?:)?\/\/[^"']+)["']/gi;
  for (const match of html.matchAll(cssImportRe)) {
    if (match[1]) record(match[1]);
  }

  return found;
}

export function visibleHtmlWordCount(html: string): number {
  const stripped = html
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&[a-z0-9#]+;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return 0;
  return stripped.split(" ").length;
}

export const htmlEmptyRule: LintRule = {
  id: "html.empty",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Each HTML block's props.title and props.html.",
  exclusions: [],
  suggestion: "Provide a descriptive title and non-empty self-contained HTML markup.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of htmlBlocks(blocks)) {
      const title = typeof block.props.title === "string" ? block.props.title.trim() : "";
      const html = typeof block.props.html === "string" ? block.props.html.trim() : "";
      if (!title) {
        matches.push({
          blockId: block.id,
          field: "props.title",
          evidence: "empty title",
          message: "HTML block has an empty title. Set props.title to describe what the graphic shows.",
        });
      }
      if (!html) {
        matches.push({
          blockId: block.id,
          field: "props.html",
          evidence: "empty html",
          message: "HTML block has empty markup. Add self-contained HTML or remove the block.",
        });
      }
    }
    return matches;
  },
};

export const htmlExternalResourceRule: LintRule = {
  id: "html.external-resource",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Remote subresource URLs inside props.html.",
  exclusions: ["Regular anchor hyperlinks (<a href=\"https://...\">)"],
  suggestion: "Inline styles, SVGs, and scripts or use data URIs. Remote subresources are aborted by the sandbox.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of htmlBlocks(blocks)) {
      const html = typeof block.props.html === "string" ? block.props.html : "";
      for (const url of findExternalSubresources(html)) {
        matches.push({
          blockId: block.id,
          field: "props.html",
          evidence: url,
          message: `HTML block loads external subresource "${url}". The sandbox blocks network requests, so inline the asset instead.`,
        });
      }
    }
    return matches;
  },
};

export const htmlScriptFlagRule: LintRule = {
  id: "html.script-flag",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "HTML blocks containing <script> tags without allowScripts: true.",
  exclusions: [],
  suggestion: "Set props.allowScripts to true when script execution is required, or remove the <script> tag.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of htmlBlocks(blocks)) {
      const html = typeof block.props.html === "string" ? block.props.html : "";
      const hasScript = /<script(?:\s[^>]*)?>/i.test(html);
      if (hasScript && block.props.allowScripts !== true) {
        matches.push({
          blockId: block.id,
          field: "props.allowScripts",
          evidence: "script-without-allowScripts",
          message: "HTML block includes a <script> tag without allowScripts: true, so the viewer blocks the script. Set allowScripts: true or remove the script.",
        });
      }
    }
    return matches;
  },
};

export const htmlTextHeavyRule: LintRule = {
  id: "html.text-heavy",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory check for HTML blocks with heavy prose copy (>350 visible words).",
  exclusions: [],
  suggestion: `Keep HTML blocks focused on visual structure (advisory max ${MAX_HTML_VISIBLE_WORDS} visible words). Move explanatory prose into document paragraphs.`,
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of htmlBlocks(blocks)) {
      const html = typeof block.props.html === "string" ? block.props.html : "";
      const words = visibleHtmlWordCount(html);
      if (words > MAX_HTML_VISIBLE_WORDS) {
        matches.push({
          blockId: block.id,
          field: "props.html",
          evidence: "over cap",
          message: `HTML block renders ${words} visible words (advisory max ${MAX_HTML_VISIBLE_WORDS}). Move long explanatory copy into document paragraphs.`,
        });
      }
    }
    return matches;
  },
};

export const htmlLintRules: readonly LintRule[] = [
  htmlEmptyRule,
  htmlExternalResourceRule,
  htmlScriptFlagRule,
  htmlTextHeavyRule,
];

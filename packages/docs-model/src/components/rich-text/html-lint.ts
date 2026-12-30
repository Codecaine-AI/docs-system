import type { DocBlock } from "../../doc-schema";
import type { LintRule, RuleMatch } from "../../lint/types";

const DOCS_PATH = "10-system-design/40-block-vocabulary/20-media-and-embeds/40-html";

/** Calibrated from corpus HTML blocks (median 27 words; interactive multi-tab diagrams can be larger). */
export const MAX_HTML_VISIBLE_WORDS = 350;

function htmlBlocks(blocks: readonly DocBlock[]): DocBlock[] {
  return blocks.filter((b) => b.type === "html");
}

function stripHtmlComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, "");
}

function isAllowedInlineAssetUrl(url: string): boolean {
  const clean = url.trim();
  if (!clean) return true;
  return /^(?:data:|#)/i.test(clean);
}

/**
 * Find remote or relative subresource URLs that the viewer CSP sandbox and headless Chromium abort:
 * src/href/poster on subresource tags, and CSS url() / @import inside <style> or style="" only.
 * Anchor links (<a href="...">), data: URIs, fragment #refs, and HTML comments are allowed.
 */
export function findExternalSubresources(html: string): string[] {
  const cleanHtml = stripHtmlComments(html);
  const found: string[] = [];
  const seen = new Set<string>();
  const record = (url: string) => {
    const trimmed = url.trim();
    if (!trimmed || isAllowedInlineAssetUrl(trimmed) || seen.has(trimmed)) return;
    seen.add(trimmed);
    found.push(trimmed);
  };

  // Subresource tags with src=, href=, or poster= (never <a>, never data-src=).
  const tagRe = /<(img|script|link|iframe|video|audio|source|embed|object)\b([^>]*)>/gi;
  const attrRe = /(?:^|\s)(?:src|href|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/gi;
  for (const tagMatch of cleanHtml.matchAll(tagRe)) {
    const attrs = tagMatch[2] ?? "";
    for (const attrMatch of attrs.matchAll(attrRe)) {
      const url = attrMatch[1] ?? attrMatch[2] ?? attrMatch[3];
      if (url) record(url);
    }
  }

  // CSS url(...) and @import inside <style> blocks and inline style="..." attributes only.
  const cssSnippets: string[] = [];
  for (const styleBlock of cleanHtml.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    if (styleBlock[1]) cssSnippets.push(styleBlock[1]);
  }
  for (const inlineStyle of cleanHtml.matchAll(/(?:^|\s)style\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const val = inlineStyle[1] ?? inlineStyle[2];
    if (val) cssSnippets.push(val);
  }

  const cssUrlRe = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/gi;
  const cssImportRe = /@import\s+(?:"([^"]+)"|'([^']+)')/gi;
  for (const css of cssSnippets) {
    for (const match of css.matchAll(cssUrlRe)) {
      const url = match[1] ?? match[2] ?? match[3];
      if (url) record(url);
    }
    for (const match of css.matchAll(cssImportRe)) {
      const url = match[1] ?? match[2];
      if (url) record(url);
    }
  }

  return found;
}

const NON_EXECUTABLE_SCRIPT_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "text/template",
  "text/plain",
]);

function hasExecutableScriptTag(cleanHtml: string): boolean {
  const scriptRe = /<script\b([^>]*)>/gi;
  for (const match of cleanHtml.matchAll(scriptRe)) {
    const attrs = match[1] ?? "";
    const typeMatch = attrs.match(/(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+))/i);
    const scriptType = (typeMatch?.[1] ?? typeMatch?.[2] ?? typeMatch?.[3] ?? "").trim().toLowerCase();
    if (scriptType && NON_EXECUTABLE_SCRIPT_TYPES.has(scriptType)) continue;
    return true;
  }
  return false;
}

function hasInlineEventHandler(cleanHtml: string): boolean {
  // Skip quoted attribute values, which can contain both ">" and example handlers.
  return /<[a-z][\w:-]*(?=[\s/])(?:"[^"]*"|'[^']*'|[^"'<>])*[\s/]on[\w:-]+\s*=/i.test(cleanHtml);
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
  applicability: "Remote or relative subresource URLs inside props.html.",
  exclusions: ["Regular anchor hyperlinks (<a href=\"...\">), data: URIs, and fragment #refs"],
  suggestion: "Inline styles, SVGs, and scripts or use data URIs. Remote and relative subresources are blocked by the sandbox.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of htmlBlocks(blocks)) {
      const html = typeof block.props.html === "string" ? block.props.html : "";
      for (const url of findExternalSubresources(html)) {
        matches.push({
          blockId: block.id,
          field: "props.html",
          evidence: url,
          message: `HTML block references subresource "${url}". The sandbox blocks remote and relative fetches, so inline the asset or use a data URI.`,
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
  applicability: "HTML blocks containing executable <script> tags or inline event handlers without allowScripts: true.",
  exclusions: ["Non-executable data scripts such as type=\"application/json\""],
  suggestion: "Set props.allowScripts to true when script execution is required, or remove the script or inline handler.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of htmlBlocks(blocks)) {
      if (block.props.allowScripts === true) continue;
      const html = typeof block.props.html === "string" ? block.props.html : "";
      const cleanHtml = stripHtmlComments(html);
      if (hasExecutableScriptTag(cleanHtml)) {
        matches.push({
          blockId: block.id,
          field: "props.allowScripts",
          evidence: "script-without-allowScripts",
          message: "HTML block includes a <script> tag without allowScripts: true, so the viewer blocks it. Set allowScripts: true or remove the script.",
        });
      }
      if (hasInlineEventHandler(cleanHtml)) {
        matches.push({
          blockId: block.id,
          field: "props.allowScripts",
          evidence: "inline-handler-without-allowScripts",
          message: "HTML block uses an inline event handler (such as onclick) without allowScripts: true, so the sandbox blocks it. Set allowScripts: true or remove the handler.",
        });
      }
    }
    return matches;
  },
};

export const htmlUnusedScriptsRule: LintRule = {
  id: "html.unused-allow-scripts",
  docsPath: DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "HTML blocks with allowScripts enabled but no executable script or inline handler.",
  exclusions: ["Script URLs and inline event handlers"],
  suggestion: "Remove props.allowScripts or set it to false.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of htmlBlocks(blocks)) {
      if (block.props.allowScripts !== true || typeof block.props.html !== "string") continue;
      const html = stripHtmlComments(block.props.html);
      if (hasExecutableScriptTag(html) || hasInlineEventHandler(html) || /javascript\s*:/i.test(html)) continue;
      matches.push({
        blockId: block.id,
        field: "props.allowScripts",
        evidence: "unused-allowScripts",
        message: "This HTML block enables scripts but has no executable script or inline event handler.",
      });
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
  htmlUnusedScriptsRule,
  htmlTextHeavyRule,
];

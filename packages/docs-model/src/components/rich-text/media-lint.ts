import { isBareBundleSrc } from "@codecaine-ai/docs-model/bundle-src";
import type { LintRule, RuleMatch } from "../../lint/types";

const IMAGE_DOCS_PATH = "10-system-design/40-block-vocabulary/10-text-and-media/10-rich-text/16-image";
const IMAGE_GRID_DOCS_PATH = "10-system-design/40-block-vocabulary/10-text-and-media/10-rich-text/19-image-grid";
const VIDEO_DOCS_PATH = "10-system-design/40-block-vocabulary/10-text-and-media/10-rich-text/17-video";
const RICH_TEXT_DOCS_PATH = "10-system-design/40-block-vocabulary/10-text-and-media/10-rich-text";

const GENERIC_ALT_RE = /^(?:image|img|photo|picture|screenshot|figure|diagram|pic|graphic|untitled|placeholder|test)\.?$/i;

export const mediaImageSrcMissingRule: LintRule = {
  id: "media.image-src-missing",
  docsPath: IMAGE_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Every image block in a document.",
  exclusions: [],
  suggestion: "Upload the image with docs_asset_upload and set props.src to its ./assets/images/... path.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "image") continue;
      const src = typeof block.props.src === "string" ? block.props.src.trim() : "";
      if (!src) {
        matches.push({
          blockId: block.id,
          field: "props.src",
          evidence: "missing-src",
          message: "Image block has no src. Upload the asset with docs_asset_upload and set props.src.",
        });
      }
    }
    return matches;
  },
};

export const mediaImageAltGenericRule: LintRule = {
  id: "media.image-alt-generic",
  docsPath: IMAGE_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Alt text on image blocks and image-grid entries.",
  exclusions: ["Missing alt text (covered by structure.image-alt)"],
  suggestion: "Replace placeholder alt text with a short factual description of what the image shows.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type === "image") {
        const alt = typeof block.props.alt === "string" ? block.props.alt.trim() : "";
        const src = typeof block.props.src === "string" ? block.props.src.trim() : "";
        if (alt && GENERIC_ALT_RE.test(alt)) {
          matches.push({
            blockId: block.id,
            field: "props.alt",
            evidence: `${src}:${alt}`,
            message: `Image alt text "${alt}" is a generic placeholder. Describe what the image shows.`,
          });
        }
      } else if (block.type === "image-grid" && Array.isArray(block.props.images)) {
        block.props.images.forEach((raw: unknown, index: number) => {
          if (!raw || typeof raw !== "object") return;
          const item = raw as { src?: unknown; alt?: unknown };
          const alt = typeof item.alt === "string" ? item.alt.trim() : "";
          const src = typeof item.src === "string" ? item.src.trim() : "";
          if (alt && GENERIC_ALT_RE.test(alt)) {
            matches.push({
              blockId: block.id,
              field: `props.images[${index}].alt`,
              evidence: `${src}:${alt}`,
              message: `Image grid item ${index + 1} uses generic placeholder alt text "${alt}". Describe what the image shows.`,
            });
          }
        });
      }
    }
    return matches;
  },
};

export const mediaImageGridMinItemsRule: LintRule = {
  id: "media.image-grid-min-items",
  docsPath: IMAGE_GRID_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Every image-grid block in a document.",
  exclusions: [],
  suggestion: "Put 2 or more images in an image-grid, or use a single image block for one illustration.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "image-grid") continue;
      const images = Array.isArray(block.props.images) ? block.props.images : [];
      if (images.length < 2) {
        matches.push({
          blockId: block.id,
          field: "props.images",
          evidence: "too-few",
          message:
            images.length === 0
              ? "Image grid has zero images. Add 2 or more images or remove the block."
              : "Image grid has only 1 image. Use an image block for a single illustration or add a comparison image.",
        });
      }
    }
    return matches;
  },
};

export const mediaImageGridBundleSrcRule: LintRule = {
  id: "media.image-grid-bundle-src",
  docsPath: IMAGE_GRID_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Bundle asset paths inside image-grid props.images[].src.",
  exclusions: ["Root-relative bundle paths and external http(s) URLs"],
  suggestion: "Prefix bundle image paths with ./ (such as ./assets/images/...) so every media block follows one convention.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "image-grid" || !Array.isArray(block.props.images)) continue;
      block.props.images.forEach((raw: unknown, index: number) => {
        if (!raw || typeof raw !== "object") return;
        const src = typeof (raw as { src?: unknown }).src === "string" ? (raw as { src: string }).src.trim() : "";
        if (!src || !isBareBundleSrc(src)) return;
        matches.push({
          blockId: block.id,
          field: `props.images[${index}].src`,
          evidence: src,
          message: `Image grid src "${src}" must be prefixed with ./ (such as ./assets/images/...) for consistent bundle resolution.`,
        });
      });
    }
    return matches;
  },
};

export const mediaImageGridDuplicateSrcRule: LintRule = {
  id: "media.image-grid-duplicate-src",
  docsPath: IMAGE_GRID_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Duplicate image src paths inside one image-grid block.",
  exclusions: [],
  suggestion: "Remove duplicate image entries so each slot in the image-grid shows a distinct image.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "image-grid" || !Array.isArray(block.props.images)) continue;
      const seen = new Set<string>();
      block.props.images.forEach((raw: unknown, index: number) => {
        if (!raw || typeof raw !== "object") return;
        const src = typeof (raw as { src?: unknown }).src === "string" ? (raw as { src: string }).src.trim() : "";
        if (!src) return;
        const normalized = src.replace(/^\.\//, "");
        if (seen.has(normalized)) {
          matches.push({
            blockId: block.id,
            field: `props.images[${index}].src`,
            evidence: src,
            message: `Image grid repeats "${src}". Show distinct images in each slot.`,
          });
          return;
        }
        seen.add(normalized);
      });
    }
    return matches;
  },
};

export const mediaImageGridLabelMissingRule: LintRule = {
  id: "media.image-grid-label-missing",
  docsPath: IMAGE_GRID_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory check for image-grid items missing both heading and caption.",
  exclusions: [],
  suggestion: "Add a short heading or caption on each image-grid entry so readers can tell the panels apart.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "image-grid" || !Array.isArray(block.props.images)) continue;
      block.props.images.forEach((raw: unknown, index: number) => {
        if (!raw || typeof raw !== "object") return;
        const item = raw as { src?: unknown; heading?: unknown; caption?: unknown };
        const heading = typeof item.heading === "string" ? item.heading.trim() : "";
        const caption = typeof item.caption === "string" ? item.caption.trim() : "";
        if (!heading && !caption) {
          const src = typeof item.src === "string" && item.src.trim() ? item.src.trim() : "(missing src)";
          matches.push({
            blockId: block.id,
            field: `props.images[${index}].heading`,
            evidence: `unlabeled:${src}`,
            message: `Image grid item ${index + 1} has neither heading nor caption. Label each panel for comparison.`,
          });
        }
      });
    }
    return matches;
  },
};

export const mediaVideoSourceMissingRule: LintRule = {
  id: "media.video-source-missing",
  docsPath: VIDEO_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Every video block in a document.",
  exclusions: [],
  suggestion: "Set either props.src (a bundle-relative ./assets/videos/... asset) or props.url (an external https:// video URL), never both and never neither.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "video") continue;
      const src = typeof block.props.src === "string" ? block.props.src.trim() : "";
      const url = typeof block.props.url === "string" ? block.props.url.trim() : "";
      if (!src && !url) {
        matches.push({
          blockId: block.id,
          field: "props.src",
          evidence: "missing-source",
          message: "Video block sets neither src nor url. Upload a video asset for src or provide an external https:// url.",
        });
      } else if (src && url) {
        matches.push({
          blockId: block.id,
          field: "props.url",
          evidence: "both-src-and-url",
          message: "Video block sets both src and url. Keep only one video source.",
        });
      }
    }
    return matches;
  },
};

export const mediaVideoUrlSchemeRule: LintRule = {
  id: "media.video-url-scheme",
  docsPath: VIDEO_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Video blocks with a non-empty props.url.",
  exclusions: [],
  suggestion: "Use an https:// (or http://) URL for external video embeds, or move local video paths to props.src.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "video") continue;
      const url = typeof block.props.url === "string" ? block.props.url.trim() : "";
      if (!url) continue;
      if (!/^https?:\/\//i.test(url)) {
        matches.push({
          blockId: block.id,
          field: "props.url",
          evidence: url,
          message: `Video url "${url}" must start with https:// or http://. Use props.src for local bundle video assets.`,
        });
      }
    }
    return matches;
  },
};

export const mediaVideoTitleMissingRule: LintRule = {
  id: "media.video-title-missing",
  docsPath: VIDEO_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory check for video blocks missing both title and caption.",
  exclusions: [],
  suggestion: "Add a short props.title or props.caption describing what the clip demonstrates.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "video") continue;
      const title = typeof block.props.title === "string" ? block.props.title.trim() : "";
      const caption = typeof block.props.caption === "string" ? block.props.caption.trim() : "";
      if (!title && !caption) {
        const src = typeof block.props.src === "string" && block.props.src.trim() ? block.props.src.trim() : "";
        const url = typeof block.props.url === "string" && block.props.url.trim() ? block.props.url.trim() : "";
        matches.push({
          blockId: block.id,
          field: "props.title",
          evidence: src || url || "untitled",
          message: "Video block has neither title nor caption. Add a concise title describing the clip.",
        });
      }
    }
    return matches;
  },
};

export const mediaAppEmbedAppMissingRule: LintRule = {
  id: "media.app-embed-app-missing",
  docsPath: RICH_TEXT_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Every app-embed block in a document.",
  exclusions: [],
  suggestion: "Set props.app to a declared codebase app ID or relative viewer path, never empty and never a hardcoded http(s):// host URL.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "app-embed") continue;
      const app = typeof block.props.app === "string" ? block.props.app.trim() : "";
      if (!app) {
        matches.push({
          blockId: block.id,
          field: "props.app",
          evidence: "missing-app",
          message: "App embed has no props.app identifier. Set props.app to the app ID declared by the codebase.",
        });
      } else if (/^https?:\/\//i.test(app)) {
        matches.push({
          blockId: block.id,
          field: "props.app",
          evidence: app,
          message: `App embed props.app "${app}" must be a codebase app ID, not a hardcoded host URL or port.`,
        });
      }
    }
    return matches;
  },
};

export const mediaAppEmbedParamsPrefixRule: LintRule = {
  id: "media.app-embed-params-prefix",
  docsPath: RICH_TEXT_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "App embed blocks with a non-empty props.params query string.",
  exclusions: [],
  suggestion: "Omit the leading '?' from props.params (for example use \"config=megaline\", not \"?config=megaline\").",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "app-embed") continue;
      const params = typeof block.props.params === "string" ? block.props.params.trim() : "";
      if (params.startsWith("?")) {
        matches.push({
          blockId: block.id,
          field: "props.params",
          evidence: params,
          message: `App embed props.params "${params}" starts with "?". Remove the leading question mark.`,
        });
      }
    }
    return matches;
  },
};

export const mediaAppEmbedTitleMissingRule: LintRule = {
  id: "media.app-embed-title-missing",
  docsPath: RICH_TEXT_DOCS_PATH,
  severity: "warning",
  enforcement: [],
  applicability: "Advisory check for app-embed blocks missing props.title.",
  exclusions: [],
  suggestion: "Add a short props.title naming the embedded app view so readers know what starts when they press Start.",
  check({ blocks }) {
    const matches: RuleMatch[] = [];
    for (const block of blocks) {
      if (block.type !== "app-embed") continue;
      const title = typeof block.props.title === "string" ? block.props.title.trim() : "";
      if (!title) {
        const app = typeof block.props.app === "string" && block.props.app.trim() ? block.props.app.trim() : "untitled";
        matches.push({
          blockId: block.id,
          field: "props.title",
          evidence: app,
          message: "App embed has no props.title. Add a concise title for the Start frame.",
        });
      }
    }
    return matches;
  },
};

export const mediaLintRules: readonly LintRule[] = [
  mediaImageSrcMissingRule,
  mediaImageAltGenericRule,
  mediaImageGridMinItemsRule,
  mediaImageGridBundleSrcRule,
  mediaImageGridDuplicateSrcRule,
  mediaImageGridLabelMissingRule,
  mediaVideoSourceMissingRule,
  mediaVideoUrlSchemeRule,
  mediaVideoTitleMissingRule,
  mediaAppEmbedAppMissingRule,
  mediaAppEmbedParamsPrefixRule,
  mediaAppEmbedTitleMissingRule,
];

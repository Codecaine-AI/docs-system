"use client";

import type { ComponentManifest } from "../types";

export const manifest: ComponentManifest = {
  name: "rich-text",
  ownedTypes: ["paragraph", "heading", "list-item", "callout", "divider", "image", "image-grid", "video", "html", "app-embed"],
  description: "The rich-text flow: typing, marks, links, lists, inline embeds.",
  authoring: {
    whenToUse: [
      "Explain in paragraphs. Use headings for sections, numbers for steps and bullets for parallel facts.",
      "Nest details, code and callouts under their item. Keep each callout to one message. Count bullets toward the limit of 4 sentences and 40 words for warning and risk, 2 sentences otherwise. Omit a title that repeats the label or body.",
      "Set checked only for tasks readers mark open or done. Use docs_list_item_set_checked to change it.",
      "Use image for a single screenshot or illustration. Use video to show motion. Supply src or url and an optional caption. Omit title. Keep essential instructions beside the media in visible text.",
      "Compare angles, stages or before and after side by side in one image-grid. Give each image a heading or caption. Keep the explanation next to the grid.",
      "Each image takes src and optional heading, alt and caption. Set columns to auto or 1 to 4. Rows grow as needed. Only images fit.",
      "Use typed blocks first. Use html when a diagram needs status, scale, geometry or a control. Supply html with inline styles and data assets. Omit title and caption. Set allowScripts=true only for scripts or handlers. The opaque-origin sandbox blocks fetch and external assets.",
      "For a live app-embed, supply a declared app. Optional fields include codebase, view, params, title, height (240 to 2000, default 480) and poster. The host resolves the URL. Start opens a sandboxed iframe. Missing apps show an unavailable note.",
      "Use code for examples to read and typed blocks for state, operations, tables and diagrams.",
    ].join(" "),
    example: "Introduce the retry policy in prose, list the recovery steps, and link to the operation definition.",
    docsPath: "10-system-design/40-block-vocabulary/10-text",
  },
};

import { mergeAttributes } from "@tiptap/core";
import { CalloutEditorNodeView } from "./callout-editor-node-view";
import type { DocBlockDescriptor } from "../../render/block-registry";
import { mdxAdapterDescriptor, stringProp } from "../../render/descriptor-helpers";
import { CARD_BODY_TEXT_CLASSES, SEMANTIC_CARD_CLASSES } from "../../render/block-classes";
import { textBlockNode } from "../../editor/core/node-helpers";
import { DocTextBlockAttrs } from "../../editor/views/atom-node-view";
import * as EffectUiNodeView from "../../editor/views/effect-ui-node-view";
import { CalloutDocsBlock } from "./CalloutDocsBlock";

/** `callout` — read-surface descriptor (via the CalloutDocsBlock MDX adapter) + ProseMirror editor node. */

/** Keep the clipboard schema unchanged; the live editor shares the read renderer. */
export const DocCallout = textBlockNode("docCallout", {
  parseHTML: () => [{ tag: 'div[data-doc-type="callout"]' }],
  renderHTML: ({ HTMLAttributes }) => [
    "div",
    mergeAttributes(HTMLAttributes, {
      "data-doc-type": "callout",
      class: `${SEMANTIC_CARD_CLASSES} ${CARD_BODY_TEXT_CLASSES}`,
    }),
    0,
  ],
}).extend({
  // The node view keeps the body editable in the contentDOM (callout-editor-node-view.ts).
  addNodeView() {
    return EffectUiNodeView.make({
      name: "docCallout",
      attrs: DocTextBlockAttrs,
      component: CalloutEditorNodeView,
      content: true,
    });
  },
});

export const calloutDescriptor: DocBlockDescriptor = mdxAdapterDescriptor({
  type: "callout",
  block: new CalloutDocsBlock(),
  data: (block, body) => ({
    id: block.id,
    tone: stringProp(block, "tone") ?? "info",
    variant: stringProp(block, "variant"),
    kind: stringProp(block, "kind"),
    title: stringProp(block, "title"),
    body,
  }),
  nestChildren: true,
});

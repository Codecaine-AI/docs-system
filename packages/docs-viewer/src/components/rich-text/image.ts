import type { DocBlockDescriptor } from "../../render/block-registry";
import { STRUCTURAL_OPS, blockAttrs, stringProp } from "../../render/descriptor-helpers";
import { WIDE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import { atomBlockNode } from "../../editor/core/node-helpers";
import { ExpandableImage } from "./image-viewer";
import { MEDIA_PANEL_CLASS, MEDIA_PANEL_FILL } from "./media-panel";

export const DocImage = atomBlockNode("docImage");

// Keep the frame around the picture alone on both read and editor surfaces.
const IMAGE_FIGURE_CLASSES = "not-prose docs-image-block my-[var(--docs-image-margin,24px)] w-fit max-w-full";
const IMAGE_FRAME_CLASSES = `${MEDIA_PANEL_CLASS} w-fit max-w-full ${MEDIA_PANEL_FILL} rounded-[var(--docs-image-radius,var(--radius,2px))] border-[length:var(--docs-image-border-width,1px)] border-[color:var(--docs-image-border,#e6e5e3)]`;
const IMAGE_CLASSES = "block h-auto w-auto max-w-full max-h-[min(var(--docs-image-max-height,480px),60vh)]";
const IMAGE_MISSING_CLASSES =
  "not-prose my-[var(--docs-image-margin,24px)] rounded-[var(--radius,2px)] border border-dashed border-[color:var(--docs-rule,#e6e5e3)] p-3 text-[length:var(--ds-font-size-ui-md)] text-[color:var(--docs-muted,#666562)]";

const isVectorSrc = (src: string) => /\.svg(?:[?#]|$)/i.test(src);

export const imageDescriptor: DocBlockDescriptor = {
  type: "image",
  targetKind: "image",
  label: "Image",
  agentDescription:
    "An image from the doc bundle's assets/images/ (D30); props: src, alt, caption.",
  patchOps: STRUCTURAL_OPS,
  // Media uses the shared wide-left lane; centering is a theme/rail opt-in
  // (block-layout.ts).
  layout: WIDE_LEFT_BLOCK_LAYOUT,
  render: (h, block, ctx) => {
    const src = stringProp(block, "src");
    const caption = stringProp(block, "caption");
    if (!src) {
      return h.figure
        .key(block.id)
        .attrs({ ...blockAttrs(block), class: IMAGE_MISSING_CLASSES })
        .children("Image block is missing a src.", ctx.renderChildren(h, block));
    }
    const resolvedSrc = ctx.resolveAssetSrc?.(src) ?? src;
    const vector = isVectorSrc(src);
    return h.figure
      .key(block.id)
      .attrs({ ...blockAttrs(block), class: IMAGE_FIGURE_CLASSES, "data-src-kind": vector ? "svg" : "raster" })
      .children(
        h.div.class(vector ? `${IMAGE_FRAME_CLASSES} p-3` : IMAGE_FRAME_CLASSES).children(
          ExpandableImage(h, {
            key: block.id,
            props: { src: resolvedSrc, alt: stringProp(block, "alt") ?? caption ?? "", title: caption, class: IMAGE_CLASSES },
          }),
        ),
        caption ? h.figcaption.children(caption) : null,
        ctx.renderChildren(h, block),
      );
  },
};

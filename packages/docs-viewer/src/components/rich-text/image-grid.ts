import type { Html } from "@effect/ui/html";
import type { DocBlockDescriptor } from "../../render/block-registry";
import { STRUCTURAL_OPS, blockAttrs } from "../../render/descriptor-helpers";
import { WIDE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import { atomBlockNode } from "../../editor/core/node-helpers";
import { ExpandableImage } from "./image-viewer";
import { MEDIA_PANEL_CLASS } from "./media-panel";

export type ImageGridItem = { src: string; heading?: string; alt?: string; caption?: string };
export type ImageGridProps = { images: ImageGridItem[]; columns?: "auto" | number | undefined };
export const DocImageGrid = atomBlockNode("docImageGrid");

/**
 * Ordered image comparisons. CSS handles wrapping; each image opens the
 * full-screen viewer. Each item is a small media panel (image-grid.css) whose
 * head is the item heading (no tile: one per item would only repeat), the
 * image fills its body, and the caption sits below the panel.
 */
export const ImageGrid = <M>(
  h: Html.H<M>,
  { images, columns = "auto", resolveAssetSrc }: ImageGridProps & { resolveAssetSrc?: ((src: string) => string) | undefined },
) =>
  h.div
    .class("docs-image-grid not-prose")
    .style({ "--docs-grid-columns": String(columns === "auto" ? 4 : columns) })
    .children(
      images.map((image, index) =>
        h.figure.key(String(index)).class("docs-image-grid-item").children(
          h.div.class(`docs-image-grid-panel ${MEDIA_PANEL_CLASS}`).children(
            image.heading
              ? h.div.class("docs-image-grid-head").children(h.span.class("docs-image-grid-heading").children(image.heading))
              : null,
            ExpandableImage(h, {
              key: String(index),
              props: {
                src: resolveAssetSrc?.(image.src) ?? image.src,
                alt: image.alt ?? image.heading ?? image.caption ?? "",
                title: image.heading ?? image.caption,
                loading: "lazy",
                decoding: "async",
              },
            }),
          ),
          image.caption ? h.figcaption.children(image.caption) : null,
        )
      ),
    );

export const imageGridDescriptor: DocBlockDescriptor = {
  type: "image-grid", targetKind: "image-grid", label: "Image Grid",
  agentDescription: "An ordered image-only comparison grid that puts related images side by side. Use it, not stacked image blocks, when 2 or more images show the same thing from different angles or stages: a shape drawing and its render, a sketch and the result, before and after. Give each image a heading that names its step or variant, place the grid next to the text that explains it, and walk the reader through the steps one at a time. Props: images [{src, heading?, alt?, caption?}], columns? (auto or integer 1 to 4). Rows grow automatically; narrow containers reduce columns. Preserve original proportions. Edit through typed insert/update block operations. No arbitrary text columns.",
  patchOps: STRUCTURAL_OPS, layout: WIDE_LEFT_BLOCK_LAYOUT,
  render: (h, block, ctx) =>
    h.div.key(block.id).attrs(blockAttrs(block)).children(
      ImageGrid(h, {
        images: (block.props["images"] ?? []) as ImageGridItem[],
        columns: block.props["columns"] as ImageGridProps["columns"],
        resolveAssetSrc: ctx.resolveAssetSrc,
      }),
      ctx.renderChildren(h, block),
    ),
};

import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { ImageIcon, Maximize2Icon } from "../../effect-ui/icons";
import { Fragment } from "../../effect-ui/view";
import type { DocBlockDescriptor } from "../../render/block-registry";
import { STRUCTURAL_OPS, blockAttrs, stringProp } from "../../render/descriptor-helpers";
import { WIDE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import { atomBlockNode } from "../../editor/core/node-helpers";
import { ImageExpandTrigger, ImageViewerDialog, imageLabel } from "./image-viewer";
import {
  MEDIA_FOCUS_RING,
  MEDIA_GHOST_BUTTON,
  MEDIA_HEAD_CLASSES,
  MEDIA_PANEL_CLASS,
  MEDIA_PANEL_FILL,
  MediaTile,
} from "./media-panel";

/** `image` — read-surface descriptor + ProseMirror editor node (atom leaf; NodeView attached in editor/views/node-views.ts). */

export const DocImage = atomBlockNode("docImage");

/*
 * The image is one media panel (media-panel.ts). The head row is chrome only:
 * the text-family image tile on the left and an icon Expand button on the
 * right, with no title, caption or file name. The body is the image, which
 * opens the same viewer on click. The caption is not drawn; it names the
 * image instead, as the alt fallback and the full-screen viewer's title.
 * Class strings are shared by both surfaces,
 * since the editor's atom node view renders this same descriptor. Every image
 * knob keeps its LIGHT default as the literal fallback: `border` /
 * `borderWidth` / `radius` draw the panel frame (the one hairline: the img
 * itself carries no border, so nothing is framed twice), `margin` the block,
 * `maxHeight` caps the img's height (never above 60vh). The width follows the
 * aspect ratio, and the w-fit figure shrinks to it; the full-screen viewer
 * still opens at full size.
 */
const IMAGE_FIGURE_CLASSES = `not-prose docs-image-block ${MEDIA_PANEL_CLASS} my-[var(--docs-image-margin,24px)] w-fit max-w-full ${MEDIA_PANEL_FILL} rounded-[var(--docs-image-radius,var(--radius,2px))] border-[length:var(--docs-image-border-width,1px)] border-[color:var(--docs-image-border,#e6e5e3)]`;
const IMAGE_HEAD_ROW_CLASSES = `${MEDIA_HEAD_CLASSES} gap-x-2`;
const IMAGE_EXPAND_CLASSES = `ml-auto ${MEDIA_GHOST_BUTTON} ${MEDIA_FOCUS_RING}`;
const IMAGE_CLASSES = "block h-auto w-auto max-w-full max-h-[min(var(--docs-image-max-height,480px),60vh)]";
/* A vector brings its own canvas and rounded frame: pad it inside the body
 * so that frame does not butt against the panel's. A raster fills the body. */
const IMAGE_BODY_SVG_CLASSES = "max-w-full p-3";
const IMAGE_BODY_RASTER_CLASSES = "max-w-full";
const IMAGE_MISSING_CLASSES =
  "not-prose my-[var(--docs-image-margin,24px)] rounded-[var(--radius,2px)] border border-dashed border-[color:var(--docs-rule,#e6e5e3)] p-3 text-[length:var(--ds-font-size-ui-md)] text-[color:var(--docs-muted,#666562)]";

const isVectorSrc = (src: string) => /\.svg(?:[?#]|$)/i.test(src);

/**
 * Head row + body of the image panel. One open state serves both triggers:
 * the head's Expand button and the image itself. The viewer returns focus to
 * the trigger that opened it. The head button also carries the
 * `data-docs-image-expand` attributes, so a statically published page (no
 * hydration) opens the viewer from it too.
 */
const ImagePanelProps = Schema.Struct({
  src: Schema.String,
  alt: Schema.String,
  title: Schema.optional(Schema.String),
  vector: Schema.Boolean,
});

const ImagePanelMessage = UiSchema.TaggedEnum({ ClickedHeadExpand: {}, ClickedImage: {}, ClosedViewer: {} });

const ImagePanel = Html.component({
  name: "ImagePanel",
  props: ImagePanelProps,
  model: Schema.Struct({ openedFrom: Schema.NullOr(Schema.Literals(["header", "image"])) }),
  message: ImagePanelMessage,
}).make({
  init: () => ({ openedFrom: null }),
  update: {
    ClickedHeadExpand: ($) => $.evolve({ openedFrom: (from) => from ?? "header" }),
    ClickedImage: ($) => $.evolve({ openedFrom: (from) => from ?? "image" }),
    ClosedViewer: ($) => $.evolve({ openedFrom: null }),
  },
  view: (h, { openedFrom }) => {
    const { src, alt, title, vector } = h.props;
    const label = imageLabel(title, alt);
    return Fragment(h, { slots: { children: [
      h.div.attrs({ class: IMAGE_HEAD_ROW_CLASSES, "data-media-head": "" }).children(
        MediaTile(h, ImageIcon),
        h.button
          .attrs({
            type: "button",
            class: IMAGE_EXPAND_CLASSES,
            "data-docs-image-expand": "",
            "data-src": src,
            "data-alt": alt,
            "data-title": label,
            "aria-label": `Open ${label} in full-screen viewer`,
            title: "Expand",
          })
          .on("click", ImagePanelMessage.ClickedHeadExpand())
          .children(Maximize2Icon(h, { size: 12, "stroke-width": 2, "aria-hidden": "true" })),
      ),
      h.div.class(vector ? IMAGE_BODY_SVG_CLASSES : IMAGE_BODY_RASTER_CLASSES).children(
        ImageExpandTrigger(h, {
          src,
          alt,
          label,
          class: IMAGE_CLASSES,
          hint: false,
          onOpen: ImagePanelMessage.ClickedImage(),
        }),
        openedFrom === null ? null : ImageViewerDialog(h, {
          props: { src, alt, title: label, returnFocus: openedFrom === "header" ? "header" : "source" },
          onEmit: { Closed: () => ImagePanelMessage.ClosedViewer() },
        }),
      ),
    ] } });
  },
});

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
        ImagePanel(h, {
          key: block.id,
          props: { src: resolvedSrc, alt: stringProp(block, "alt") ?? caption ?? "", title: caption, vector },
        }),
        ctx.renderChildren(h, block),
      );
  },
};

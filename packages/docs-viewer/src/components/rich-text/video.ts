import type { DocBlockDescriptor } from "../../render/block-registry";
import { STRUCTURAL_OPS, blockAttrs, stringProp } from "../../render/descriptor-helpers";
import { WIDE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import { atomBlockNode } from "../../editor/core/node-helpers";
import { VIDEO_AGENT_DESCRIPTION, VIDEO_LABEL, VideoBlock } from "./VideoDocsBlock";

/** `video` — read-surface descriptor (rendering VideoDocsBlock.ts) + ProseMirror editor node (atom leaf; NodeView attached in editor/views/node-views.ts). */

export const DocVideo = atomBlockNode("docVideo", ["title"]);

export const videoDescriptor: DocBlockDescriptor = {
  type: "video",
  targetKind: "video",
  label: VIDEO_LABEL,
  agentDescription: VIDEO_AGENT_DESCRIPTION,
  patchOps: STRUCTURAL_OPS,
  // Media uses the shared wide-left lane; centering is a theme/rail opt-in
  // (block-layout.ts).
  layout: WIDE_LEFT_BLOCK_LAYOUT,
  render: (h, block, ctx) => {
    const src = stringProp(block, "src");
    return h.div.key(block.id).attrs(blockAttrs(block)).children(
      VideoBlock(h, {
        key: block.id,
        props: {
          id: block.id,
          src,
          // Same optional plumbing as the image descriptor: the host decides
          // HOW a bundle-relative src resolves; raw src otherwise.
          resolvedSrc: src ? (ctx.resolveAssetSrc?.(src) ?? src) : undefined,
          url: stringProp(block, "url"),
          title: stringProp(block, "title"),
          caption: stringProp(block, "caption"),
        },
      }),
      ctx.renderChildren(h, block),
    );
  },
};

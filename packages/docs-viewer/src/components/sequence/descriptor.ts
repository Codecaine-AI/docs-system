import type { DocBlockDescriptor } from "../../render/block-registry";
import { WIDE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import { STRUCTURAL_OPS, blockAttrs, stringProp } from "../../render/descriptor-helpers";

export const descriptors: DocBlockDescriptor[] = [
  {
    type: "sequence",
    targetKind: "sequence",
    label: "Sequence",
    agentDescription:
      "An embedded sequence diagram; props: sequenceId (central sequence id) or src (sidecar path), title.",
    patchOps: STRUCTURAL_OPS,
    // Diagram media uses the shared wide-left lane; a theme may explicitly
    // opt it into centering (block-layout.ts).
    layout: WIDE_LEFT_BLOCK_LAYOUT,
    render: (h, block, ctx) => {
      const sequenceId = stringProp(block, "sequenceId");
      const src = stringProp(block, "src");
      const title = stringProp(block, "title");
      const embed =
        (sequenceId || src) && ctx.renderSequence
          ? ctx.renderSequence(h, { id: block.id, sequenceId, src, title })
          : h.div
            .class(
              "rounded-[var(--radius)] border border-dashed border-[color:var(--docs-sequence-border,var(--border))] bg-muted/30 p-3 text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground",
            )
            .children(sequenceId || src ? `Sequence embed: ${sequenceId ?? src}` : "Sequence block is missing a sequenceId or src.");
      return h.div
        .key(block.id)
        .attrs({ ...blockAttrs(block), "data-sequence-id": sequenceId, "data-sequence-src": src })
        .class("not-prose my-4")
        .children(embed, ctx.renderChildren(h, block));
    },
  },
];

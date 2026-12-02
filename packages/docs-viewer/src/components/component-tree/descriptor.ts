import { readComponentTree } from "@codecaine-ai/docs-model";
import type { DocBlockDescriptor } from "../../render/block-registry";
import { WIDE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import { El, InvalidBlockPlaceholder, STRUCTURAL_OPS, blockAttrs } from "../../render/descriptor-helpers";
import { OutlineRows } from "../outline-rows/OutlineRows";
import { COMPONENT_TREE_CSS } from "./style";

const LABEL = "Component Tree";

export const descriptors: DocBlockDescriptor[] = [
  {
    type: "component-tree",
    targetKind: "component-tree",
    label: LABEL,
    agentDescription:
      "A component render tree from a typed recursive tree: { nodes: { text; kind?: \"component\" | \"hook\" | \"branch\"; comment?; change?: \"added\" | \"modified\" | \"removed\"; source?: \"path:line\"; nodes? }[] }. Each node is one code row with tree guides; components, intrinsic tags, props, hook calls and strings are coloured by syntax role, a branch row leads with \"?\" and reads muted, comments wrap in one aligned column, source shows as a muted file:line column, and a changed node gets a +/−/~ gutter glyph and a soft row tint.",
    patchOps: STRUCTURAL_OPS,
    // Code rows with a comment column need more than a prose measure (block-layout.ts).
    layout: WIDE_LEFT_BLOCK_LAYOUT,
    render: (h, block, ctx) => {
      if (!Array.isArray(block.props.nodes)) return InvalidBlockPlaceholder(h, block, ctx, LABEL);
      return h.div.key(block.id).attrs(blockAttrs(block)).children(
        El(h, "style", null, COMPONENT_TREE_CSS),
        OutlineRows(h, {
          key: block.id,
          props: { id: block.id, blockType: "component-tree", rows: readComponentTree(block), flavor: "component" },
        }),
        ctx.renderChildren(h, block),
      );
    },
  },
];

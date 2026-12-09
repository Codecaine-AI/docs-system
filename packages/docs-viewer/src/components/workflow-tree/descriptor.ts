import { readWorkflowTree } from "@codecaine-ai/docs-model";
import type { DocBlockDescriptor } from "../../render/block-registry";
import { WIDE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import { STRUCTURAL_OPS, blockAttrs, InvalidBlockPlaceholder } from "../../render/descriptor-helpers";
import { WORKFLOW_TREE_AGENT_DESCRIPTION, WORKFLOW_TREE_LABEL, WorkflowTreeBlock } from "./WorkflowTreeDocsBlock";

export const descriptors: DocBlockDescriptor[] = [
  {
    type: "workflow-tree",
    targetKind: "workflow-tree",
    label: WORKFLOW_TREE_LABEL,
    agentDescription: WORKFLOW_TREE_AGENT_DESCRIPTION,
    patchOps: STRUCTURAL_OPS,
    // A full-width row per node beside the lane rail: the wide lane, like the other flow diagrams.
    layout: WIDE_LEFT_BLOCK_LAYOUT,
    render: (h, block, ctx) => {
      if (!Array.isArray(block.props.lanes) || !Array.isArray(block.props.nodes)) {
        return InvalidBlockPlaceholder(h, block, ctx, WORKFLOW_TREE_LABEL);
      }
      return h.div.key(block.id).attrs(blockAttrs(block)).children(
        WorkflowTreeBlock(h, readWorkflowTree(block)),
        ctx.renderChildren(h, block),
      );
    },
  },
];

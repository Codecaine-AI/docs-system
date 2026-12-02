import { readProcessOutlineSteps } from "@codecaine-ai/docs-model";
import type { DocBlockDescriptor } from "../../render/block-registry";
import { WIDE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import { STRUCTURAL_OPS, blockAttrs } from "../../render/descriptor-helpers";
import { AGENT_DESCRIPTION, LABEL, ProcessOutlineDocsBlock } from "./ProcessOutlineDocsBlock";

export const descriptors: DocBlockDescriptor[] = [
  {
    type: "process-outline",
    targetKind: "process-outline",
    label: LABEL,
    agentDescription: AGENT_DESCRIPTION,
    patchOps: STRUCTURAL_OPS,
    // Wide-data block: the step rail + note cards need more than a prose
    // measure (block-layout.ts).
    layout: WIDE_LEFT_BLOCK_LAYOUT,
    render: (h, block, ctx) =>
      h.div.key(block.id).attrs(blockAttrs(block)).children(
        ProcessOutlineDocsBlock(h, { id: block.id, steps: readProcessOutlineSteps(block) }),
        ctx.renderChildren(h, block),
      ),
  },
];

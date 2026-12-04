import { readChartSpec } from "@codecaine-ai/docs-model";
import type { DocBlockDescriptor } from "../../render/block-registry";
import { WIDE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import { STRUCTURAL_OPS, blockAttrs } from "../../render/descriptor-helpers";
import { CHART_AGENT_DESCRIPTION, CHART_LABEL, ChartBlock, ChartInvalid } from "./ChartDocsBlock";

export const descriptors: DocBlockDescriptor[] = [
  {
    type: "chart",
    targetKind: "chart",
    label: CHART_LABEL,
    agentDescription: CHART_AGENT_DESCRIPTION,
    patchOps: STRUCTURAL_OPS,
    // A chart draws at 720 units wide, so it takes the wide lane (block-layout.ts).
    layout: WIDE_LEFT_BLOCK_LAYOUT,
    render: (h, block, ctx) => {
      const read = readChartSpec(block.props);
      return h.div.key(block.id).attrs(blockAttrs(block)).children(
        read.ok ? ChartBlock(h, { key: block.id, props: { id: block.id, spec: read.spec, interactive: ctx.interactiveCharts === true } }) : ChartInvalid(h, read.issues[0]),
        ctx.renderChildren(h, block),
      );
    },
  },
];

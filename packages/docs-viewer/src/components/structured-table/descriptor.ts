import type { DocBlock } from "@codecaine-ai/docs-model/doc-schema";
import type { TableCell } from "@codecaine-ai/docs-model";
import type { DocBlockDescriptor } from "../../render/block-registry";
import { WIDE_LEFT_BLOCK_LAYOUT } from "../../render/block-layout";
import { isTableCellValue } from "./cell-content";
import {
  STRUCTURAL_OPS,
  blockAttrs,
  InvalidBlockPlaceholder,
  stringProp,
} from "../../render/descriptor-helpers";
import {
  STRUCTURED_TABLE_AGENT_DESCRIPTION,
  STRUCTURED_TABLE_LABEL,
  StructuredTableBlock,
  type StructuredTableBlockProps,
} from "./StructuredTableDocsBlock";

function structuredTableData(block: DocBlock): StructuredTableBlockProps | null {
  const { columns, rows } = block.props;
  if (!Array.isArray(columns) || columns.length === 0) return null;
  if (!columns.every(isTableCellValue)) return null;
  if (!Array.isArray(rows)) return null;
  if (!rows.every((row): row is TableCell[] => Array.isArray(row) && row.every(isTableCellValue))) return null;
  const title = stringProp(block, "title");
  const density = stringProp(block, "density");
  return {
    id: block.id,
    columns,
    rows,
    ...(title === undefined ? {} : { title }),
    ...(density === "compact" || density === "normal" || density === "relaxed" ? { density } : {}),
  };
}

export const descriptors: DocBlockDescriptor[] = [
  {
    type: "structured-table",
    targetKind: "structured-table",
    label: STRUCTURED_TABLE_LABEL,
    agentDescription: STRUCTURED_TABLE_AGENT_DESCRIPTION,
    patchOps: STRUCTURAL_OPS,
    // Wide-data block: columns need more room than a prose measure allows
    // (block-layout.ts).
    layout: WIDE_LEFT_BLOCK_LAYOUT,
    render: (h, block, ctx) => {
      const data = structuredTableData(block);
      if (!data) return InvalidBlockPlaceholder(h, block, ctx, STRUCTURED_TABLE_LABEL);
      return h.div.key(block.id).attrs(blockAttrs(block)).children(
        StructuredTableBlock(h, { key: block.id, props: data }),
        ctx.renderChildren(h, block),
      );
    },
  },
];

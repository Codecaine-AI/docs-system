"use client";

import { Type } from "@sinclair/typebox";
import { defineComponentAction } from "../../define";
import { issue, workflowTreeResult } from "../lib";
import { readWorkflowTree, WorkflowTreeNodeSchema, type WorkflowTreeNode } from "../state";

export const addNode = defineComponentAction({
  action: "workflow-tree.addNode",
  blockType: "workflow-tree",
  description:
    "Add a node as the last row, or as the row right after `afterId`. Its lane must exist and each parent must sit above it.",
  params: Type.Object({
    node: WorkflowTreeNodeSchema,
    afterId: Type.Optional(
      Type.String({ minLength: 1, description: "Id of the node the new row goes right after; omit to append." }),
    ),
  }),
  apply(block, params) {
    const { lanes, nodes } = readWorkflowTree(block);
    let index = nodes.length;
    if (params.afterId !== undefined) {
      const after = nodes.findIndex((node) => node.id === params.afterId);
      if (after < 0) return issue("$.params.afterId", `No node with id "${params.afterId}".`);
      index = after + 1;
    }
    nodes.splice(index, 0, structuredClone(params.node) as WorkflowTreeNode);
    return workflowTreeResult(lanes, nodes);
  },
});

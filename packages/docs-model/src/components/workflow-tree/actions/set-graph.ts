"use client";

import { Type } from "@sinclair/typebox";
import { defineComponentAction } from "../../define";
import { workflowTreeResult } from "../lib";
import { WorkflowTreeLaneSchema, WorkflowTreeNodeSchema, type WorkflowTreeLane, type WorkflowTreeNode } from "../state";

export const setGraph = defineComponentAction({
  action: "workflow-tree.setGraph",
  blockType: "workflow-tree",
  description:
    "Bulk replace: swap all lanes and nodes. Lane order is column order (lane 0 is the trunk); node order is row order, and each parent must sit earlier.",
  params: Type.Object({
    lanes: Type.Array(WorkflowTreeLaneSchema, { description: "Complete lane list, in column order." }),
    nodes: Type.Array(WorkflowTreeNodeSchema, { description: "Complete node list, in row order, top-down." }),
  }),
  apply(_block, params) {
    return workflowTreeResult(
      structuredClone(params.lanes) as WorkflowTreeLane[],
      structuredClone(params.nodes) as WorkflowTreeNode[],
    );
  },
});

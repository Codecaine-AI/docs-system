"use client";

import { Type } from "@sinclair/typebox";
import { defineComponentAction } from "../../define";
import { issue, workflowTreeResult } from "../lib";
import { readWorkflowTree, WorkflowTreeStatusSchema, type WorkflowTreeStatus } from "../state";

export const updateNode = defineComponentAction({
  action: "workflow-tree.updateNode",
  blockType: "workflow-tree",
  description:
    "Patch one node's title, points, status, lane or parents; omitted fields stay. The node keeps its row.",
  params: Type.Object({
    id: Type.String({ minLength: 1, description: "Id of the node to patch." }),
    title: Type.Optional(Type.String({ description: "New title." })),
    points: Type.Optional(Type.Array(Type.String(), { description: "Replacement points; [] removes them all." })),
    status: Type.Optional(WorkflowTreeStatusSchema),
    lane: Type.Optional(Type.String({ minLength: 1, description: "Id of the lane to move the node to." })),
    parents: Type.Optional(
      Type.Array(Type.String({ minLength: 1 }), { description: "Replacement parent ids; each must sit above the node." }),
    ),
  }),
  apply(block, params) {
    const { lanes, nodes } = readWorkflowTree(block);
    const node = nodes.find((candidate) => candidate.id === params.id);
    if (!node) return issue("$.params.id", `No node with id "${params.id}".`);
    if (params.title !== undefined) node.title = params.title;
    if (params.points !== undefined) node.points = [...params.points];
    if (params.status !== undefined) node.status = params.status as WorkflowTreeStatus;
    if (params.lane !== undefined) node.lane = params.lane;
    if (params.parents !== undefined) node.parents = [...params.parents];
    return workflowTreeResult(lanes, nodes);
  },
});

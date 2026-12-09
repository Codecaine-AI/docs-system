"use client";

import { Type } from "@sinclair/typebox";
import { defineComponentAction } from "../../define";
import { issue, workflowTreeResult } from "../lib";
import { readWorkflowTree } from "../state";

export const removeNode = defineComponentAction({
  action: "workflow-tree.removeNode",
  blockType: "workflow-tree",
  description:
    "Remove one node. Refused while another node lists it as a parent: update or remove that child first.",
  params: Type.Object({
    id: Type.String({ minLength: 1, description: "Id of the node to remove." }),
  }),
  apply(block, params) {
    const { lanes, nodes } = readWorkflowTree(block);
    const index = nodes.findIndex((node) => node.id === params.id);
    if (index < 0) return issue("$.params.id", `No node with id "${params.id}".`);
    const children = nodes.filter((node) => node.parents.includes(params.id)).map((node) => `"${node.id}"`);
    if (children.length > 0) {
      return issue("$.params.id", `Node "${params.id}" is a parent of ${children.join(", ")}. Update or remove those nodes first.`);
    }
    nodes.splice(index, 1);
    return workflowTreeResult(lanes, nodes);
  },
});

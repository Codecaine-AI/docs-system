"use client";

import type { ComponentBundle } from "../types";
import { addNode } from "./actions/add-node";
import { removeNode } from "./actions/remove-node";
import { setGraph } from "./actions/set-graph";
import { updateNode } from "./actions/update-node";
import { workflowTreeAgentView } from "./agent-view";
import { manifest } from "./manifest";
import { workflowTreeState } from "./state";

export const workflowTreeComponent: ComponentBundle = {
  manifest,
  states: { "workflow-tree": workflowTreeState },
  actions: [setGraph, addNode, updateNode, removeNode],
  agentView: workflowTreeAgentView,
};

export { layoutWorkflowTree } from "./lib";
export type { WorkflowTreeLayout, WorkflowTreeRowLayout } from "./lib";
export * from "./state";

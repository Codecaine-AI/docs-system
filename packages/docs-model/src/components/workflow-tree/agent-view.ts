"use client";

import type { DocBlock } from "../../doc-schema";
import type { ComponentBundle } from "../types";
import { layoutWorkflowTree } from "./lib";
import { readWorkflowTree, type WorkflowTreeStatus } from "./state";

const MARKER: Record<WorkflowTreeStatus, string> = {
  done: "[x]",
  active: "[>]",
  planned: "[ ]",
  dropped: "[-]",
};

/**
 * Deterministic markdown projection: one fenced outline.
 * - The first line lists the lanes as `lanes: <id> "<label>", ...`.
 * - Each node is one line in row order, indented two spaces per fork depth:
 *   `<marker> <title>  {id=<id> lane=<lane> parents=<a,b>}`, where the marker is
 *   [x] done, [>] active, [ ] planned or [-] dropped.
 * - Each point follows as a `- <point>` bullet, four spaces deeper than its node.
 */
function projectWorkflowTree(block: DocBlock): string {
  const props = readWorkflowTree(block);
  if (props.lanes.length === 0 && props.nodes.length === 0) return "";
  const layout = layoutWorkflowTree(props);
  const lines = [`lanes: ${props.lanes.map((lane) => `${lane.id} "${lane.label}"`).join(", ")}`];
  props.nodes.forEach((node, row) => {
    const indent = "  ".repeat(layout.rows[row]?.depth ?? 0);
    const parents = node.parents.length > 0 ? ` parents=${node.parents.join(",")}` : "";
    lines.push(`${indent}${MARKER[node.status]} ${node.title}  {id=${node.id} lane=${node.lane}${parents}}`);
    for (const point of node.points) lines.push(`${indent}    - ${point}`);
  });
  return "```workflow-tree\n" + lines.join("\n") + "\n```";
}

export const workflowTreeAgentView: ComponentBundle["agentView"] = (block) => {
  switch (block.type) {
    case "workflow-tree":
      return projectWorkflowTree(block);
    default:
      return null;
  }
};

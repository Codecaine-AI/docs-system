"use client";

import { Type, type Static } from "@sinclair/typebox";
import type { DocBlock, DocValidationIssue } from "../../doc-schema";
import type { BlockStateDefinition } from "../types";

export const WORKFLOW_TREE_STATUSES = ["done", "active", "planned", "dropped"] as const;

export const WorkflowTreeStatusSchema = Type.Union(
  WORKFLOW_TREE_STATUSES.map((status) => Type.Literal(status)),
  { description: "done, active, planned or dropped. A lane whose last node is dropped ends in a stub." },
);

export const WorkflowTreeLaneSchema = Type.Object(
  {
    id: Type.String({ minLength: 1, description: "Lane id; unique in the block. Nodes name it in `lane`." }),
    label: Type.String({ description: "Lane label." }),
  },
  { additionalProperties: false },
);

export const WorkflowTreeNodeSchema = Type.Object(
  {
    id: Type.String({ minLength: 1, description: "Node id; unique in the block." }),
    lane: Type.String({ minLength: 1, description: "Id of the lane the node sits on." }),
    parents: Type.Array(Type.String({ minLength: 1 }), {
      description: "Ids of the parent nodes; each must sit earlier in `nodes`. A parent on another lane forks or merges.",
    }),
    status: WorkflowTreeStatusSchema,
    title: Type.String({
      description: "The only text a closed row shows: Title Case, 3 to 7 words, says what happened at that step.",
    }),
    points: Type.Array(Type.String(), {
      description: "Bullets shown when the row opens; one fact each, 5 at most. Empty means the row does not open.",
    }),
  },
  { additionalProperties: false },
);

/** Lane order is column order (lane 0 is the trunk); node order is row order, top-down. */
export const WorkflowTreeState = Type.Object(
  {
    lanes: Type.Array(WorkflowTreeLaneSchema),
    nodes: Type.Array(WorkflowTreeNodeSchema),
  },
  { additionalProperties: false },
);

export type WorkflowTreeStatus = (typeof WORKFLOW_TREE_STATUSES)[number];
export type WorkflowTreeLane = Static<typeof WorkflowTreeLaneSchema>;
export type WorkflowTreeNode = Static<typeof WorkflowTreeNodeSchema>;
export type WorkflowTreeProps = Static<typeof WorkflowTreeState>;

/**
 * Invariants beyond the schema: lane and node ids are unique, each node names
 * a lane, each parent exists earlier in the array (so the graph has no cycle)
 * and appears once, and each title has text.
 */
export function checkWorkflowTree(props: Record<string, unknown>, basePath: string): DocValidationIssue[] {
  const issues: DocValidationIssue[] = [];
  const lanes = (props.lanes ?? []) as WorkflowTreeLane[];
  const nodes = (props.nodes ?? []) as WorkflowTreeNode[];
  const laneIds = new Set<string>();
  lanes.forEach((lane, index) => {
    if (laneIds.has(lane.id)) {
      issues.push({ path: `${basePath}.lanes[${index}].id`, message: `Duplicate lane id "${lane.id}".` });
    }
    laneIds.add(lane.id);
  });
  const allIds = new Set(nodes.map((node) => node.id));
  const seen = new Set<string>();
  nodes.forEach((node, index) => {
    const at = `${basePath}.nodes[${index}]`;
    if (seen.has(node.id)) issues.push({ path: `${at}.id`, message: `Duplicate node id "${node.id}".` });
    if (!laneIds.has(node.lane)) issues.push({ path: `${at}.lane`, message: `No lane with id "${node.lane}".` });
    const parents = new Set<string>();
    node.parents.forEach((parent, p) => {
      const parentAt = `${at}.parents[${p}]`;
      if (parents.has(parent)) {
        issues.push({ path: parentAt, message: `Node "${node.id}" lists parent "${parent}" twice.` });
      } else if (!seen.has(parent)) {
        issues.push({
          path: parentAt,
          message: allIds.has(parent)
            ? `Parent "${parent}" of node "${node.id}" must sit earlier in nodes.`
            : `No node with id "${parent}".`,
        });
      }
      parents.add(parent);
    });
    if (node.title.trim().length === 0) issues.push({ path: `${at}.title`, message: `Node "${node.id}" has an empty title.` });
    seen.add(node.id);
  });
  return issues;
}

export const workflowTreeState: BlockStateDefinition = {
  schema: WorkflowTreeState,
  carriesText: false,
  check: checkWorkflowTree,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isStatus(value: unknown): value is WorkflowTreeStatus {
  return typeof value === "string" && (WORKFLOW_TREE_STATUSES as readonly string[]).includes(value);
}

const strings = (raw: unknown): string[] =>
  Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];

/** Tolerant read: skips malformed lanes and nodes, always returns fresh objects. */
export function readWorkflowTree(block: DocBlock): WorkflowTreeProps {
  const lanes = Array.isArray(block.props.lanes)
    ? block.props.lanes.flatMap((item): WorkflowTreeLane[] =>
        isRecord(item) && typeof item.id === "string" && item.id.length > 0
          ? [{ id: item.id, label: typeof item.label === "string" ? item.label : "" }]
          : [],
      )
    : [];
  const nodes = Array.isArray(block.props.nodes)
    ? block.props.nodes.flatMap((item): WorkflowTreeNode[] =>
        isRecord(item) && typeof item.id === "string" && item.id.length > 0 && typeof item.lane === "string"
          ? [{
              id: item.id,
              lane: item.lane,
              parents: strings(item.parents),
              status: isStatus(item.status) ? item.status : "planned",
              title: typeof item.title === "string" ? item.title : "",
              points: strings(item.points),
            }]
          : [],
      )
    : [];
  return { lanes, nodes };
}

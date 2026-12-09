"use client";

import { Value } from "@sinclair/typebox/value";
import type { DocValidationIssue } from "../../doc-schema";
import { schemaIssues } from "../define";
import type { ComponentActionResult } from "../types";
import { workflowTreeState, type WorkflowTreeLane, type WorkflowTreeNode, type WorkflowTreeStatus } from "./state";

/** Where one node draws: everything the renderer needs, so it holds no graph logic of its own. */
export interface WorkflowTreeRowLayout {
  /** The node id. */
  id: string;
  /** Row index, the node's position in `nodes`. */
  row: number;
  /** Column of the node's lane; 0 is the trunk. */
  lane: number;
  /** Fork hops from the trunk; rows indent 16px per level. */
  depth: number;
  status: WorkflowTreeStatus;
  /** The node starts its lane from a parent on another lane. */
  isFork: boolean;
  /** Lane of the parent a fork starts from; null when the node is no fork. */
  forkFrom: number | null;
  /** The node has a parent on its own lane and parents on other lanes, which curve into it. */
  isMerge: boolean;
  /** Lanes whose line curves into this node, sorted; empty when the node is no merge. */
  mergeFrom: number[];
  /** Lanes that start at this row by forking off this node, sorted. */
  forksOut: number[];
  /** The node's own lane line comes in from the row above. */
  lineAbove: boolean;
  /** The node's own lane line goes on to a row below. */
  lineBelow: boolean;
  /** The lane ends here and the node is dropped: draw a stub, not a merge. */
  deadEnd: boolean;
  /** Other lanes whose vertical line passes straight through this row, sorted. */
  through: number[];
}

export interface WorkflowTreeLayout {
  laneCount: number;
  rows: WorkflowTreeRowLayout[];
}

const sorted = (values: Iterable<number>) => [...new Set(values)].sort((a, b) => a - b);

/**
 * Pure layout of a workflow tree. Expects props that pass the state check; an
 * unknown lane falls back to lane 0 and an unknown or later parent is ignored.
 *
 * A lane's line spans from the row it starts at (its first node, or the row of
 * the parent it forks from) to the row it ends at (its last node, or the last
 * node on another lane it merges into).
 */
export function layoutWorkflowTree(props: {
  lanes: readonly WorkflowTreeLane[];
  nodes: readonly WorkflowTreeNode[];
}): WorkflowTreeLayout {
  const laneIndex = new Map(props.lanes.map((lane, index) => [lane.id, index] as const));
  const laneOf = props.nodes.map((node) => laneIndex.get(node.lane) ?? 0);
  const rowOf = new Map<string, number>();
  const parentRows = props.nodes.map((node, row) => {
    const rows = node.parents.flatMap((parent) => {
      const at = rowOf.get(parent);
      return at === undefined ? [] : [at];
    });
    if (!rowOf.has(node.id)) rowOf.set(node.id, row);
    return rows;
  });

  const laneCount = props.lanes.length;
  const start: number[] = Array(laneCount).fill(Infinity);
  const end: number[] = Array(laneCount).fill(-Infinity);
  const laneDepth = new Map<number, number>();
  const extend = (lane: number, row: number) => {
    start[lane] = Math.min(start[lane] ?? Infinity, row);
    end[lane] = Math.max(end[lane] ?? -Infinity, row);
  };

  const partial = props.nodes.map((node, row) => {
    const lane = laneOf[row]!;
    const parents = parentRows[row]!;
    const own = parents.filter((p) => laneOf[p] === lane);
    const cross = parents.filter((p) => laneOf[p] !== lane);
    const isFork = own.length === 0 && cross.length > 0;
    const isMerge = own.length > 0 && cross.length > 0;
    extend(lane, row);
    if (isFork) extend(lane, cross[0]!);
    if (isMerge) for (const p of cross) extend(laneOf[p]!, row);
    if (!laneDepth.has(lane)) {
      // A lane's depth is fixed by its first node: one hop deeper than the lane it forks from.
      const forkedFrom = isFork ? laneDepth.get(laneOf[cross[0]!]!) : undefined;
      laneDepth.set(lane, lane === 0 ? 0 : forkedFrom === undefined ? 1 : forkedFrom + 1);
    }
    return { node, row, lane, isFork, isMerge, cross };
  });

  const forksOut = new Map<number, number[]>();
  for (const { lane, isFork, cross } of partial) {
    if (!isFork) continue;
    const from = cross[0]!;
    forksOut.set(from, [...(forksOut.get(from) ?? []), lane]);
  }

  const rows = partial.map(({ node, row, lane, isFork, isMerge, cross }): WorkflowTreeRowLayout => {
    const lineBelow = (end[lane] ?? row) > row;
    const through: number[] = [];
    for (let other = 0; other < laneCount; other++) {
      if (other !== lane && start[other]! < row && end[other]! > row) through.push(other);
    }
    return {
      id: node.id,
      row,
      lane,
      depth: laneDepth.get(lane) ?? 0,
      status: node.status,
      isFork,
      forkFrom: isFork ? laneOf[cross[0]!]! : null,
      isMerge,
      mergeFrom: isMerge ? sorted(cross.map((p) => laneOf[p]!)) : [],
      forksOut: sorted(forksOut.get(row) ?? []),
      lineAbove: (start[lane] ?? row) < row,
      lineBelow,
      deadEnd: !lineBelow && node.status === "dropped",
      through,
    };
  });
  return { laneCount, rows };
}

export function issue(path: string, message: string): ComponentActionResult {
  return { ok: false, issues: [{ path, message }] };
}

/** Validate the whole next state (schema plus check) and return it as a props patch, or its issues. */
export function workflowTreeResult(lanes: WorkflowTreeLane[], nodes: WorkflowTreeNode[]): ComponentActionResult {
  const next: Record<string, unknown> = { lanes, nodes };
  const issues: DocValidationIssue[] = Value.Check(workflowTreeState.schema, next)
    ? (workflowTreeState.check?.(next, "$.props") ?? [])
    : schemaIssues(Value.Errors(workflowTreeState.schema, next), "$.props");
  if (issues.length > 0) return { ok: false, issues };
  return { ok: true, props: { lanes, nodes } };
}

/**
 * Workflow tree layout: the per-row rail plan the renderer draws.
 *
 * The rail is drawn row by row, never as one picture, so it stays correct in
 * static markup with no script while a reader opens rows (rows grow). Each row
 * has a fixed 32px top zone: the dot sits at its middle (y 16), merge curves
 * come in over its upper half (0 to 16) and fork curves leave over its lower
 * half (16 to 32). Below the zone only straight lines run, and they stretch to
 * the row's bottom edge, whatever its height.
 *
 * Graph meaning (the block contract):
 * - Fork: a node whose parent is on another lane, and that has no parent on
 *   its own lane, starts its lane from that parent.
 * - Merge: a node with a parent on its own lane plus parents on other lanes;
 *   those lanes curve into it.
 * - A lane ends at its last node. A dropped node with no children ends its
 *   lane in a stub (a dead end).
 * - Depth: the number of fork hops from the trunk (lane 0). The trunk is
 *   depth 0, and a row indents one step per depth level.
 *
 * Pure: no DOM. Bad references are tolerated (an unknown lane reads as the
 * trunk, an unknown or later parent is skipped); the structural check in
 * docs-model is what refuses them.
 */

export type WorkflowTreeStatus = "done" | "active" | "planned" | "dropped";
export type WorkflowTreeLane = { readonly id: string; readonly label: string };
export type WorkflowTreeNode = {
  readonly id: string;
  readonly lane: string;
  readonly parents: ReadonlyArray<string>;
  readonly status: WorkflowTreeStatus;
  readonly title: string;
  readonly points: ReadonlyArray<string>;
};
export type WorkflowTreeProps = { readonly lanes: ReadonlyArray<WorkflowTreeLane>; readonly nodes: ReadonlyArray<WorkflowTreeNode> };

/** How a stretch of lane line draws: solid in the lane color, dashed (planned) or grey (dropped). */
export type WorkflowTreeLineState = "done" | "planned" | "dropped";

/** Where a straight segment starts in its row: the row top, the dot (y 16) or the end of the top zone (y 32). */
export type WorkflowTreeLineFrom = "top" | "dot" | "zone";
/** Where a straight segment ends in its row: the dot (y 16) or the row's bottom edge. */
export type WorkflowTreeLineTo = "dot" | "bottom";

export type WorkflowTreeLine = {
  readonly lane: number;
  readonly from: WorkflowTreeLineFrom;
  readonly to: WorkflowTreeLineTo;
  readonly state: WorkflowTreeLineState;
};

/** A curve in the top zone: a fork from this row's dot down to `lane`, or a merge from `lane` into the dot. */
export type WorkflowTreeCurve = {
  readonly lane: number;
  readonly state: WorkflowTreeLineState;
  /** Departure (fork) or arrival (merge) angle from the vertical, in radians: nearest lane steepest. */
  readonly angle: number;
};

export type WorkflowTreeRow = {
  readonly node: WorkflowTreeNode;
  /** The row's lane index (column), 0 = trunk. */
  readonly lane: number;
  /** Fork hops from the trunk: the row indents one step per level. */
  readonly depth: number;
  /** The dot is a ring (a root, a merge or the trunk's end) rather than a solid dot. */
  readonly ring: boolean;
  /** The row's lane starts here: no parent on its own lane. */
  readonly laneStart: boolean;
  /** The row's lane ends here: no child continues it on its own lane. */
  readonly laneEnd: boolean;
  /** A dropped node with no children: its lane ends in a stub. */
  readonly stub: boolean;
  /** Straight segments in this row, dropped (grey) ones first so live lanes cross over them. */
  readonly lines: ReadonlyArray<WorkflowTreeLine>;
  /** Fork curves that leave this row's dot. */
  readonly forks: ReadonlyArray<WorkflowTreeCurve>;
  /** Merge curves that come into this row's dot. */
  readonly merges: ReadonlyArray<WorkflowTreeCurve>;
};

export type WorkflowTreeLayout = {
  readonly laneCount: number;
  readonly rows: ReadonlyArray<WorkflowTreeRow>;
};

// Fan angles from the vertical, nearest lane to farthest lane (the approved prototype's).
export const FAN_MIN = Math.PI * 0.17;
export const FAN_MAX = Math.PI * 0.5;

const STATE_RANK: Record<WorkflowTreeLineState, number> = { dropped: 0, planned: 1, done: 2 };

const edgeState = (parent: WorkflowTreeNode, child: WorkflowTreeNode): WorkflowTreeLineState =>
  child.status === "planned" || parent.status === "planned" ? "planned" : child.status === "dropped" ? "dropped" : "done";

/** Evenly spaced angles for curves that share one dot, ordered by lane distance. */
const fan = (count: number, index: number) => FAN_MIN + (FAN_MAX - FAN_MIN) * (count === 1 ? 0.25 : index / (count - 1));

// Three stretches of a row per lane: A = top to dot, B = dot to zone end, C = zone end to bottom.
type Stretch = 0 | 1 | 2;

export function layoutWorkflowTree(props: WorkflowTreeProps): WorkflowTreeLayout {
  const { lanes, nodes } = props;
  const laneIndex = new Map(lanes.map((lane, index) => [lane.id, index]));
  const laneOf = (node: WorkflowTreeNode) => laneIndex.get(node.lane) ?? 0;
  const rowOf = new Map(nodes.map((node, index) => [node.id, index]));

  // Parents that exist and sit earlier; anything else is skipped.
  const parentRows = nodes.map((node, row) => {
    const seen = new Set<number>();
    for (const id of node.parents) {
      const at = rowOf.get(id);
      if (at !== undefined && at < row) seen.add(at);
    }
    return [...seen];
  });
  const childCount = nodes.map(() => 0);
  for (const parents of parentRows) for (const at of parents) childCount[at]! += 1;
  const lane = nodes.map(laneOf);
  const isMerge = nodes.map((_, row) => parentRows[row]!.some((at) => lane[at] === lane[row]));

  // Depth per node: the trunk is 0; a fork is one deeper than its parent; a lane keeps its depth.
  const depth: number[] = [];
  nodes.forEach((_, row) => {
    const parents = parentRows[row]!;
    if (lane[row] === 0) return void depth.push(0);
    const own = parents.find((at) => lane[at] === lane[row]);
    if (own !== undefined) return void depth.push(depth[own]!);
    const from = parents[0];
    depth.push(from === undefined ? 1 : depth[from]! + 1);
  });

  // Line occupancy: occ[row][lane][stretch] = the strongest state drawn there.
  const occ = nodes.map(() => new Map<number, Array<WorkflowTreeLineState | undefined>>());
  const mark = (row: number, laneAt: number, stretches: ReadonlyArray<Stretch>, state: WorkflowTreeLineState) => {
    const cells = occ[row]!.get(laneAt) ?? [undefined, undefined, undefined];
    for (const s of stretches) {
      const was = cells[s];
      if (was === undefined || STATE_RANK[state] > STATE_RANK[was]) cells[s] = state;
    }
    occ[row]!.set(laneAt, cells);
  };
  const run = (laneAt: number, fromRow: number, first: ReadonlyArray<Stretch>, toRow: number, state: WorkflowTreeLineState) => {
    mark(fromRow, laneAt, first, state);
    for (let row = fromRow + 1; row < toRow; row++) mark(row, laneAt, [0, 1, 2], state);
    mark(toRow, laneAt, [0], state);
  };

  const forks: Array<Array<{ lane: number; state: WorkflowTreeLineState; distance: number }>> = nodes.map(() => []);
  const merges: Array<Array<{ lane: number; state: WorkflowTreeLineState; distance: number }>> = nodes.map(() => []);
  nodes.forEach((child, row) => {
    for (const at of parentRows[row]!) {
      const state = edgeState(nodes[at]!, child);
      const distance = Math.abs(lane[at]! - lane[row]!);
      if (lane[at] === lane[row]) {
        // Same lane: down from the parent's dot to the child's dot.
        run(lane[row]!, at, [1, 2], row, state);
      } else if (isMerge[row]) {
        // Merge: down the parent's lane, then a curve into the child's dot (top zone of the child row).
        mark(at, lane[at]!, [1, 2], state);
        for (let between = at + 1; between < row; between++) mark(between, lane[at]!, [0, 1, 2], state);
        merges[row]!.push({ lane: lane[at]!, state, distance });
      } else {
        // Fork: a curve out of the parent's dot (top zone of the parent row), then down the child's lane.
        forks[at]!.push({ lane: lane[row]!, state, distance });
        run(lane[row]!, at, [2], row, state);
      }
    }
  });

  const curves = (list: Array<{ lane: number; state: WorkflowTreeLineState; distance: number }>): WorkflowTreeCurve[] =>
    [...list]
      .sort((a, b) => a.distance - b.distance)
      .map((curve, index, sorted) => ({ lane: curve.lane, state: curve.state, angle: fan(sorted.length, index) }));

  const FROM: Record<Stretch, WorkflowTreeLineFrom> = { 0: "top", 1: "dot", 2: "zone" };
  const lines = (row: number): WorkflowTreeLine[] => {
    const out: WorkflowTreeLine[] = [];
    for (const [laneAt, cells] of [...occ[row]!.entries()].sort((a, b) => a[0] - b[0])) {
      // Join runs of stretches with one state into one segment. A run that ends in
      // stretch A stops at the dot; one that reaches B or C runs to the bottom.
      let start = 0;
      for (let s = 1; s <= 3; s++) {
        if (s < 3 && cells[s] === cells[start]) continue;
        const state = cells[start];
        if (state !== undefined) out.push({ lane: laneAt, from: FROM[start as Stretch], to: s - 1 === 0 ? "dot" : "bottom", state });
        start = s;
      }
    }
    return out.sort((a, b) => STATE_RANK[a.state] - STATE_RANK[b.state]);
  };

  const rows = nodes.map((node, row): WorkflowTreeRow => {
    const ownLaneChild = nodes.some((_, at) => at > row && lane[at] === lane[row] && parentRows[at]!.includes(row));
    return {
      node,
      lane: lane[row]!,
      depth: depth[row]!,
      ring: parentRows[row]!.length === 0 || (isMerge[row]! && parentRows[row]!.some((at) => lane[at] !== lane[row])) || (lane[row] === 0 && childCount[row] === 0),
      laneStart: !parentRows[row]!.some((at) => lane[at] === lane[row]),
      laneEnd: !ownLaneChild,
      stub: node.status === "dropped" && childCount[row] === 0,
      lines: lines(row),
      forks: curves(forks[row]!),
      merges: curves(merges[row]!),
    };
  });
  return { laneCount: Math.max(lanes.length, 1), rows };
}

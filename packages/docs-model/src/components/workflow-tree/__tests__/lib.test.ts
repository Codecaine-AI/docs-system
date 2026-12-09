"use client";

import { describe, expect, it } from "bun:test";
import type { DocBlock } from "../../../doc-schema";
import { workflowTreeComponent } from "../index";
import { layoutWorkflowTree } from "../lib";
import type { WorkflowTreeNode, WorkflowTreeStatus } from "../state";

const node = (id: string, lane: string, parents: string[], status: WorkflowTreeStatus = "done", points: string[] = []): WorkflowTreeNode => ({
  id,
  lane,
  parents,
  status,
  title: id,
  points,
});

// trunk forks into a, b and c; b is dropped at once; c forks d, then c is dropped;
// a and d merge back into the trunk, which goes on to an active node.
const LANES = ["trunk", "a", "b", "c", "d"].map((id) => ({ id, label: id }));
const NODES = [
  node("ask", "trunk", []),
  node("quiet", "a", ["ask"]),
  node("dense", "b", ["ask"], "dropped"),
  node("cards", "c", ["ask"]),
  node("tweak", "d", ["cards"]),
  node("cards-end", "c", ["cards"], "dropped"),
  node("merge", "trunk", ["ask", "quiet", "tweak"]),
  node("next", "trunk", ["merge"], "active"),
];

describe("layoutWorkflowTree", () => {
  it("places forks, merges, a nested branch and dropped lanes", () => {
    const { laneCount, rows } = layoutWorkflowTree({ lanes: LANES, nodes: NODES });
    expect(laneCount).toBe(5);
    expect(rows.map((r) => [r.id, r.lane, r.depth, r.isFork, r.forkFrom, r.isMerge, r.mergeFrom, r.forksOut])).toEqual([
      ["ask", 0, 0, false, null, false, [], [1, 2, 3]],
      ["quiet", 1, 1, true, 0, false, [], []],
      ["dense", 2, 1, true, 0, false, [], []],
      ["cards", 3, 1, true, 0, false, [], [4]],
      ["tweak", 4, 2, true, 3, false, [], []],
      ["cards-end", 3, 1, false, null, false, [], []],
      ["merge", 0, 0, false, null, true, [1, 4], []],
      ["next", 0, 0, false, null, false, [], []],
    ]);
    expect(rows.map((r) => [r.id, r.lineAbove, r.lineBelow, r.deadEnd, r.through])).toEqual([
      ["ask", false, true, false, []],
      ["quiet", true, true, false, [0, 2, 3]],
      ["dense", true, false, true, [0, 1, 3]],
      ["cards", true, true, false, [0, 1]],
      ["tweak", true, true, false, [0, 1, 3]],
      ["cards-end", true, false, true, [0, 1, 4]],
      ["merge", true, true, false, []],
      ["next", true, false, false, []],
    ]);
  });

  it("lays out the blank state as no rows", () => {
    expect(layoutWorkflowTree({ lanes: [], nodes: [] })).toEqual({ laneCount: 0, rows: [] });
  });
});

describe("workflow-tree agent view", () => {
  it("projects one line per node, indented by depth, with its points as bullets", () => {
    const block: DocBlock = {
      id: "b1",
      type: "workflow-tree",
      props: {
        lanes: [{ id: "trunk", label: "Main" }, { id: "a", label: "Quiet Rows" }],
        nodes: [
          { ...node("ask", "trunk", []), title: "Ask for Row Layouts" },
          { ...node("quiet", "a", ["ask"], "dropped", ["Too Sparse on Phones"]), title: "Try Quiet Rows" },
          { ...node("next", "trunk", ["ask"], "planned"), title: "Ship the Dense Rows" },
        ],
      },
      children: [],
    };
    expect(workflowTreeComponent.agentView(block, {} as never)).toBe([
      "```workflow-tree",
      'lanes: trunk "Main", a "Quiet Rows"',
      "[x] Ask for Row Layouts  {id=ask lane=trunk}",
      "  [-] Try Quiet Rows  {id=quiet lane=a parents=ask}",
      "      - Too Sparse on Phones",
      "[ ] Ship the Dense Rows  {id=next lane=trunk parents=ask}",
      "```",
    ].join("\n"));
  });
});

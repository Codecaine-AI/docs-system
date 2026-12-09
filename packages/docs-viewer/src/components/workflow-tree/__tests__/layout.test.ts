import { describe, expect, it } from "bun:test";
import { FAN_MAX, FAN_MIN, layoutWorkflowTree } from "../layout";
import { GRAPH } from "./fixture";

const layout = layoutWorkflowTree(GRAPH);
const row = (id: string) => layout.rows.find((r) => r.node.id === id)!;
/** A row's straight segments as `lane:from-to:state`. */
const segs = (id: string) => row(id).lines.map((l) => `${l.lane}:${l.from}-${l.to}:${l.state}`).sort();

describe("layoutWorkflowTree", () => {
  it("keeps node order and gives each row its lane and fork depth", () => {
    expect(layout.rows.map((r) => [r.node.id, r.lane, r.depth])).toEqual([
      ["ask", 0, 0], ["fork", 0, 0], ["a1", 1, 1], ["b1", 3, 1], ["c1", 4, 1],
      ["d1", 2, 2], ["a3", 1, 1], ["pick", 0, 0], ["r2", 0, 0], ["ship", 0, 0],
    ]);
  });

  it("fans the forks out of the parent row, nearest lane steepest, and runs each new lane from the zone's end", () => {
    expect(row("fork").forks.map((f) => [f.lane, f.state])).toEqual([[1, "done"], [3, "dropped"], [4, "dropped"]]);
    expect(row("fork").forks.map((f) => f.angle)).toEqual([FAN_MIN, (FAN_MIN + FAN_MAX) / 2, FAN_MAX]);
    // The trunk runs through (one joined segment); the forked lanes start below the curves.
    expect(segs("fork")).toEqual(["0:top-bottom:done", "1:zone-bottom:done", "3:zone-bottom:dropped", "4:zone-bottom:dropped"]);
    expect(row("a1").laneStart).toBe(true);
  });

  it("passes live lanes through a row full height and ends a dropped lane at its dot with a stub", () => {
    expect(segs("b1")).toEqual(["0:top-bottom:done", "1:top-bottom:done", "2:top-bottom:done", "3:top-dot:dropped", "4:top-bottom:dropped"]);
    expect(row("b1").stub).toBe(true);
    expect(row("b1").laneEnd).toBe(true);
    expect(row("a1").stub).toBe(false);
  });

  it("curves other lanes into a merge and draws its dot as a ring", () => {
    expect(row("a3").merges.map((m) => [m.lane, m.state])).toEqual([[2, "done"]]);
    expect(row("pick").merges.map((m) => m.lane)).toEqual([1]);
    // The merged lane has no straight segment in the merge row: its curve covers the top half.
    expect(segs("pick")).toEqual(["0:top-bottom:done"]);
    expect(layout.rows.filter((r) => r.ring).map((r) => r.node.id)).toEqual(["ask", "a3", "pick", "ship"]);
  });

  it("dashes the edge into a planned node", () => {
    expect(segs("r2")).toContain("0:dot-bottom:planned");
    expect(segs("ship")).toEqual(["0:top-dot:planned"]);
  });

  it("reads a blank graph and skips unknown or later parents", () => {
    expect(layoutWorkflowTree({ lanes: [], nodes: [] })).toEqual({ laneCount: 1, rows: [] });
    const odd = layoutWorkflowTree({
      lanes: [{ id: "main", label: "Main" }],
      nodes: [
        { id: "x", lane: "main", parents: ["missing", "y"], status: "done", title: "X Starts Here", points: [] },
        { id: "y", lane: "nowhere", parents: ["x"], status: "done", title: "Y Follows X", points: [] },
      ],
    });
    expect(odd.rows.map((r) => [r.lane, r.laneStart, r.lines.length])).toEqual([[0, true, 1], [0, false, 1]]);
  });
});

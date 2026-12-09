"use client";

import { describe, expect, it } from "bun:test";
import { Value } from "@sinclair/typebox/value";
import { WorkflowTreeState, workflowTreeState } from "../state";

const node = (id: string, lane: string, parents: string[] = [], title = "Ask for Row Layouts") => ({
  id,
  lane,
  parents,
  status: "done",
  title,
  points: [],
});

const LANES = [{ id: "trunk", label: "Main" }, { id: "a", label: "Variant A" }];

describe("workflow-tree state schema", () => {
  it("accepts the blank state and a fork", () => {
    expect(Value.Check(WorkflowTreeState, { lanes: [], nodes: [] })).toBe(true);
    expect(Value.Check(WorkflowTreeState, { lanes: LANES, nodes: [node("ask", "trunk"), node("try", "a", ["ask"])] })).toBe(true);
  });

  it.each([
    ["a stray root prop", { lanes: [], nodes: [], title: "Run" }],
    ["an unknown status", { lanes: LANES, nodes: [{ ...node("ask", "trunk"), status: "blocked" }] }],
    ["a stray node prop", { lanes: LANES, nodes: [{ ...node("ask", "trunk"), color: "red" }] }],
    ["a node without points", { lanes: LANES, nodes: [{ id: "ask", lane: "trunk", parents: [], status: "done", title: "Ask" }] }],
  ])("rejects %s", (_name, props) => {
    expect(Value.Check(WorkflowTreeState, props)).toBe(false);
  });
});

describe("workflow-tree state check", () => {
  it("passes a valid graph", () => {
    expect(workflowTreeState.check!({ lanes: LANES, nodes: [node("ask", "trunk"), node("try", "a", ["ask"])] }, "$.props")).toEqual([]);
  });

  it.each([
    ["duplicate lane ids", [...LANES, { id: "a", label: "Again" }], [node("ask", "trunk")],
      ['$.props.lanes[2].id: Duplicate lane id "a".']],
    ["duplicate node ids", LANES, [node("ask", "trunk"), node("ask", "a", [])],
      ['$.props.nodes[1].id: Duplicate node id "ask".']],
    ["an unknown lane", LANES, [node("ask", "side")],
      ['$.props.nodes[0].lane: No lane with id "side".']],
    ["a missing parent", LANES, [node("ask", "trunk", ["gone"])],
      ['$.props.nodes[0].parents[0]: No node with id "gone".']],
    ["a parent that sits later, which would allow a cycle", LANES, [node("ask", "trunk", ["try"]), node("try", "a", ["ask"])],
      ['$.props.nodes[0].parents[0]: Parent "try" of node "ask" must sit earlier in nodes.']],
    ["a duplicate parent", LANES, [node("ask", "trunk"), node("try", "a", ["ask", "ask"])],
      ['$.props.nodes[1].parents[1]: Node "try" lists parent "ask" twice.']],
    ["a blank title", LANES, [node("ask", "trunk", [], "   ")],
      ['$.props.nodes[0].title: Node "ask" has an empty title.']],
  ])("refuses %s", (_name, lanes, nodes, expected) => {
    const issues = workflowTreeState.check!({ lanes, nodes }, "$.props");
    expect(issues.map((issue) => `${issue.path}: ${issue.message}`)).toEqual(expected);
  });
});

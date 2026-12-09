"use client";

import { describe, expect, it } from "bun:test";
import type { DocBlock } from "../../../doc-schema";
import { checkParams } from "../../define";
import type { ComponentAction, ComponentActionResult } from "../../types";
import { addNode } from "../actions/add-node";
import { removeNode } from "../actions/remove-node";
import { setGraph } from "../actions/set-graph";
import { updateNode } from "../actions/update-node";
import type { WorkflowTreeNode } from "../state";

const node = (id: string, lane: string, parents: string[] = []): WorkflowTreeNode => ({
  id,
  lane,
  parents,
  status: "done",
  title: "Ask for Row Layouts",
  points: [],
});

function treeBlock(): DocBlock {
  return {
    id: "b1",
    type: "workflow-tree",
    props: {
      lanes: [{ id: "trunk", label: "Main" }, { id: "a", label: "Quiet Rows" }],
      nodes: [node("ask", "trunk"), node("quiet", "a", ["ask"]), node("merge", "trunk", ["ask", "quiet"])],
    },
    children: [],
  };
}

function run(action: ComponentAction, block: DocBlock, params: Record<string, unknown>): ComponentActionResult {
  const before = JSON.stringify(block);
  const issues = checkParams(action, params);
  const result =
    issues.length > 0
      ? { ok: false as const, issues }
      : "apply" in action
        ? action.apply(block, params)
        : (() => {
            throw new Error("Expected a local action.");
          })();
  expect(JSON.stringify(block)).toBe(before);
  return result;
}

function mustOk(result: ComponentActionResult): Record<string, unknown> {
  if (!result.ok) throw new Error(`Expected ok, got issues: ${JSON.stringify(result.issues)}`);
  return result.props;
}

function mustFail(result: ComponentActionResult): string[] {
  if (result.ok) throw new Error(`Expected issues, got props: ${JSON.stringify(result.props)}`);
  return result.issues.map((issue) => `${issue.path}: ${issue.message}`);
}

const ids = (props: Record<string, unknown>) => (props.nodes as WorkflowTreeNode[]).map((n) => n.id);

describe("workflow-tree.setGraph", () => {
  it("replaces lanes and nodes, and can empty the block", () => {
    const props = mustOk(run(setGraph, treeBlock(), { lanes: [{ id: "trunk", label: "Main" }], nodes: [node("only", "trunk")] }));
    expect(props).toEqual({ lanes: [{ id: "trunk", label: "Main" }], nodes: [node("only", "trunk")] });
    expect(mustOk(run(setGraph, treeBlock(), { lanes: [], nodes: [] }))).toEqual({ lanes: [], nodes: [] });
  });

  it("refuses a graph whose parent sits below its child", () => {
    expect(mustFail(run(setGraph, treeBlock(), {
      lanes: [{ id: "trunk", label: "Main" }],
      nodes: [node("a", "trunk", ["b"]), node("b", "trunk")],
    }))).toEqual(['$.props.nodes[0].parents[0]: Parent "b" of node "a" must sit earlier in nodes.']);
  });
});

describe("workflow-tree.addNode", () => {
  it.each([
    ["appends by default", {}, ["ask", "quiet", "merge", "next"]],
    ["inserts right after afterId", { afterId: "quiet" }, ["ask", "quiet", "next", "merge"]],
  ])("%s", (_name, extra, expected) => {
    expect(ids(mustOk(run(addNode, treeBlock(), { node: node("next", "a", ["quiet"]), ...extra })))).toEqual(expected);
  });

  it.each([
    ["an unknown afterId", { node: node("next", "a"), afterId: "gone" }, ['$.params.afterId: No node with id "gone".']],
    ["a parent below the new row", { node: node("next", "a", ["merge"]), afterId: "ask" },
      ['$.props.nodes[1].parents[0]: Parent "merge" of node "next" must sit earlier in nodes.']],
    ["an id already in use", { node: node("quiet", "a", ["ask"]) }, ['$.props.nodes[3].id: Duplicate node id "quiet".']],
  ])("refuses %s", (_name, params, expected) => {
    expect(mustFail(run(addNode, treeBlock(), params))).toEqual(expected);
  });
});

describe("workflow-tree.updateNode", () => {
  it("patches only the given fields and keeps the row", () => {
    const props = mustOk(run(updateNode, treeBlock(), { id: "quiet", title: "Reviewer Picks Quiet Rows", status: "active", points: ["Rows Stay Calm"] }));
    expect((props.nodes as WorkflowTreeNode[])[1]).toEqual({
      id: "quiet", lane: "a", parents: ["ask"], status: "active", title: "Reviewer Picks Quiet Rows", points: ["Rows Stay Calm"],
    });
  });

  it.each([
    ["an unknown id", { id: "gone", title: "Ask Again Now" }, ['$.params.id: No node with id "gone".']],
    ["a parent that sits below the node", { id: "quiet", parents: ["merge"] },
      ['$.props.nodes[1].parents[0]: Parent "merge" of node "quiet" must sit earlier in nodes.']],
    ["an unknown lane", { id: "quiet", lane: "side" }, ['$.props.nodes[1].lane: No lane with id "side".']],
    ["an unknown status", { id: "quiet", status: "blocked" }, ["$.params.status: status must be one of: done, active, planned, dropped"]],
  ])("refuses %s", (_name, params, expected) => {
    expect(mustFail(run(updateNode, treeBlock(), params))).toEqual(expected);
  });
});

describe("workflow-tree.removeNode", () => {
  it("removes a node no other node lists as a parent", () => {
    expect(ids(mustOk(run(removeNode, treeBlock(), { id: "merge" })))).toEqual(["ask", "quiet"]);
  });

  it.each([
    ["a node that is still a parent", "quiet", ['$.params.id: Node "quiet" is a parent of "merge". Update or remove those nodes first.']],
    ["an unknown id", "gone", ['$.params.id: No node with id "gone".']],
  ])("refuses %s", (_name, id, expected) => {
    expect(mustFail(run(removeNode, treeBlock(), { id }))).toEqual(expected);
  });
});

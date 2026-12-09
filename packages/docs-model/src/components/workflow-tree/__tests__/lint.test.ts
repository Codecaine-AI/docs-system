import { describe, expect, it } from "bun:test";
import { runLintRules } from "../../../lint/engine";
import { document } from "../../../lint/fixtures";
import { workflowTreeLintRules } from "../lint";
import type { WorkflowTreeNode } from "../state";

const base = (id: string, parents: string[] = [], title = "Ask for Row Layouts", points: string[] = []): WorkflowTreeNode => ({
  id,
  lane: "trunk",
  parents,
  status: "done",
  title,
  points,
});

/** Findings of every workflow-tree rule as "ruleId field". */
function findings(nodes: WorkflowTreeNode[]): string[] {
  const block = { id: "w", type: "workflow-tree" as const, props: { lanes: [{ id: "trunk", label: "Main" }], nodes }, children: [] };
  return runLintRules(document(block), { phase: "complete" }, workflowTreeLintRules).findings.map((f) => `${f.ruleId} ${f.field}`);
}

describe("workflow-tree lint rules", () => {
  it.each([
    ["Fork Into 3 Directions"],
    ["Merge: Leader Line Wins"],
    ["Reviewer Picks Quiet Rows"],
    ["Pick the A/B Variant"],
    ["Review `layoutWorkflowTree` Output"],
  ])("passes the title %p", (title) => {
    expect(findings([base("n", [], title)])).toEqual([]);
  });

  it.each([
    ["Fork into 3 directions", "workflow-tree.title-case"],
    ["Merge: the Leader Line", "workflow-tree.title-case"],
    ["Fork Lanes", "workflow-tree.title-length"],
    ["Reviewer Picks the Quiet Rows Over the Dense Ones", "workflow-tree.title-length"],
    ["Merge Commit 3fa9c21 Into Main", "workflow-tree.title-plain"],
    ["Review Round on 2026-12-09", "workflow-tree.title-plain"],
    ["Review Round on Dec 9", "workflow-tree.title-plain"],
    ["Rebase Onto origin/main Today", "workflow-tree.title-plain"],
    ["Rebase Onto `origin/main` Today", "workflow-tree.title-plain"],
  ])("flags the title %p with %p", (title, ruleId) => {
    expect(findings([base("n", [], title)])).toEqual([`${ruleId} props.nodes[0].title`]);
  });

  it("gates more than 5 points on one node", () => {
    const six = ["One Fact", "Two Fact", "Three Fact", "Four Fact", "Five Fact", "Six Fact"];
    expect(findings([base("n", [], undefined, six)])).toEqual(["workflow-tree.point-count props.nodes[0].points"]);
    expect(findings([base("n", [], undefined, six.slice(0, 5))])).toEqual([]);
  });

  it("advises a point that is not in Title Case, as a warning", () => {
    const block = { id: "w", type: "workflow-tree" as const, props: { lanes: [{ id: "trunk", label: "Main" }], nodes: [base("n", [], undefined, ["Rows Stay Calm", "too sparse on phones"])] }, children: [] };
    const report = runLintRules(document(block), { phase: "complete" }, workflowTreeLintRules);
    expect(report.findings.map((f) => [f.ruleId, f.field, f.severity])).toEqual([
      ["workflow-tree.point-title-case", "props.nodes[0].points[1]", "warning"],
    ]);
  });

  it("advises a point that repeats its title or a parent's point", () => {
    expect(findings([
      base("ask", [], "Ask for Row Layouts", ["Three Variants Wanted"]),
      base("fork", ["ask"], "Fork Into 3 Directions", ["fork into 3 directions.", "Three Variants Wanted", "Each Variant Gets a Worker"]),
    ]).sort()).toEqual([
      "workflow-tree.point-repeats props.nodes[1].points[0]",
      "workflow-tree.point-repeats props.nodes[1].points[1]",
      "workflow-tree.point-title-case props.nodes[1].points[0]",
    ]);
  });
});

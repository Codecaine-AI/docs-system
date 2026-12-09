import type { WorkflowTreeNode, WorkflowTreeProps } from "../layout";

const node = (id: string, lane: string, parents: string[], status: WorkflowTreeNode["status"], title: string, points: string[] = []): WorkflowTreeNode =>
  ({ id, lane, parents, status, title, points });

/**
 * Three forks off the trunk (two dropped), a branch off a branch that merges
 * back into its lane, a merge into the trunk, an active row and a planned tail.
 */
export const GRAPH: WorkflowTreeProps = {
  lanes: [
    { id: "main", label: "Main" },
    { id: "a", label: "Option 1" },
    { id: "a-dense", label: "Option 1, dense" },
    { id: "b", label: "Option 2" },
    { id: "c", label: "Option 3" },
  ],
  nodes: [
    node("ask", "main", [], "done", "Ask For A Tree", ["Show forks and merges"]),
    node("fork", "main", ["ask"], "done", "Fork Into 3 Directions", ["One folder per direction"]),
    node("a1", "a", ["fork"], "done", "Lane Rail With Rows", ["A narrow lane graph", "One row per node"]),
    node("b1", "b", ["fork"], "dropped", "Round Bands With Cards", ["Too heavy"]),
    node("c1", "c", ["fork"], "dropped", "Node Graph With Inspector"),
    node("d1", "a-dense", ["a1"], "done", "Try A Denser Rail", ["Pitch at 12px"]),
    node("a3", "a", ["a1", "d1"], "done", "Merge The Dense Rail", ["Keep the pitch"]),
    node("pick", "main", ["fork", "a3"], "done", "Reviewer Picks The Rail"),
    node("r2", "main", ["pick"], "active", "Barbell On Hover", ["A faint leader"]),
    node("ship", "main", ["r2"], "planned", "Build The Docs Block", ["Port the look"]),
  ],
};

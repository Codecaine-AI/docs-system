"use client";

import type { ComponentManifest } from "../types";

export const manifest: ComponentManifest = {
  name: "workflow-tree",
  ownedTypes: ["workflow-tree"],
  description:
    "Workflow Tree shows work that forks into parallel lanes and merges back, read top-down: a lane graph at the left and one row per node at the right. Each node sits on a lane, names its parent nodes and carries a status (done, active, planned or dropped). A closed row shows its title only, and the row opens to show its points.",
  authoring: {
    whenToUse:
      "Use Workflow Tree for work that forks and merges, such as agent workflows with parallel variants, git branching or review rounds. " +
      "A closed row shows its title only, and its bullets show when the reader opens the row. " +
      "Write each title so it makes sense alone: Title Case, 3 to 7 words, and say what happened at that step, such as \"Fork Into 3 Directions\", \"Reviewer Picks Quiet Rows\" or \"Merge: Leader Line Wins\". Put no refs, hashes, slugs or dates in a title. " +
      "Write points as bullets, never prose: one fact each, 5 at most, the first is the summary. Never repeat the title or a parent's point. A node with nothing to add has no points and does not open. " +
      "Use Process Outline instead for a straight sequence, and Stack for static layering.",
    example:
      "Show a design run: the ask, a fork into 3 variants, one picked and two dropped, the merge back to the trunk, then the next active and planned steps.",
    docsPath: "10-system-design/40-block-vocabulary/50-flow-and-diagrams/40-workflow-tree",
  },
};

The workflow-tree component owns one block type, `workflow-tree`. It shows work that forks into parallel lanes and merges back, read top-down. A lane graph runs at the left, and each node gets one row at the right. Use `process-outline` for a straight sequence and `stack` for static layers.

## Example

This tree shows one design run for a row layout. The request forks into 3 variants. The reviewer picks one, and the other 2 end as dead stubs. A nested fork tries an accent before the work merges back to the main lane.

```workflow-tree
lanes: main "Main", quiet "Quiet Rows", dense "Dense Grid", cards "Card Stack", leader "Leader Line"
[x] Reviewer Asks for Row Layouts  {id=ask lane=main}
    - Rows Must Read Well on Phones
[x] Fork Into 3 Directions  {id=fork lane=main parents=ask}
    - One Worker per Variant
    - Each Worker Gets the Same Brief
  [x] Quiet Rows Variant Built  {id=quiet lane=quiet parents=fork}
      - Generous Spacing and Muted Dividers
  [-] Dense Grid Variant Dropped  {id=dense lane=dense parents=fork}
      - Too Cramped at Phone Width
  [-] Card Stack Variant Dropped  {id=cards lane=cards parents=fork}
      - Cards Hide the Row Order
  [x] Reviewer Picks Quiet Rows  {id=pick lane=quiet parents=quiet}
    [x] Try a Leader Line Accent  {id=leader lane=leader parents=pick}
        - Thin Rule Links Label and Value
  [x] Merge: Leader Line Wins  {id=accent lane=quiet parents=pick,leader}
[>] Quiet Rows Land on Main  {id=land lane=main parents=fork,accent}
    - Review Round in Progress
[ ] Ship the New Row Layout  {id=ship lane=main parents=land}
```

## Author Rules

A closed row shows its title only. The bullets show when the reader opens the row.

- **Titles**

  - Each title makes sense alone and says what occurred at that step, such as "Reviewer Picks Quiet Rows".

  - Write it in Title Case with 3 to 7 words. A "Label: Rest" title such as "Merge: Leader Line Wins" is fine.

  - Put no refs, commit hashes, slugs or dates in a title.

- **Points**

  - Points are bullets, never prose. Each one holds one fact, and a node holds 5 at most.

  - The first point is the summary. No point repeats the title or a point of a parent node.

  - A node with nothing to add has no points, so its row does not open.

- **When to Use**

  - Use it for work that forks and merges, such as agent workflows with parallel variants, git branching or review rounds.

  - Use `process-outline` for a straight sequence and `stack` for a static layering.

## State Schema

`WorkflowTreeState` in `packages/docs-model/src/components/workflow-tree/state.ts` holds two arrays, `lanes` and `nodes`. The type carries no delta text (`carriesText: false`). The blank state `{ lanes: [], nodes: [] }` is valid.

- Lane order is column order, and lane 0 is the trunk. Each lane has an `id` and a `label`.

- Node order is row order, top-down. Each node has an `id`, a `lane`, its `parents`, a `status`, a `title` and its `points`.

- A status is `done`, `active`, `planned` or `dropped`.

- `workflowTreeState.check` refuses a duplicate id, an unknown lane, a blank title and a missing or duplicate parent. It also refuses a parent that sits below its child, so the graph has no cycle.

## Graph Layout

`layoutWorkflowTree` in `lib.ts` turns the props into one layout row per node, so the renderer holds no graph logic of its own.

- A fork is a node with a parent on another lane and no parent on its own lane. It starts its lane from that parent.

- A merge is a node with a parent on its own lane and parents on other lanes. Those lanes curve into it.

- A lane ends at its last node. A lane whose last node is dropped ends in a stub.

- Depth counts the fork hops from the trunk. Rows on a branch indent 16px per depth level.

- Each row also lists the other lanes whose line passes straight through it.

## Typed Actions

Four actions edit the graph. Each action is also an MCP tool, such as `docs_workflow_tree_add_node`, and each one rechecks the whole state before it saves.

- `setGraph` replaces all lanes and nodes.

- `addNode` adds a node as the last row, or right after `afterId`.

- `updateNode` patches the title, points, status, lane or parents of one node.

- `removeNode` removes one node. It refuses while another node lists that node as a parent.

## Agent Renderer

The projection is one fenced outline. The first line lists the lanes.

- Each node is one line in row order, indented two spaces per depth. The line holds a status marker, the title, then its id, lane and parents.

- The markers are `[x]` done, `[>]` active, `[ ]` planned and `[-]` dropped.

- Each point follows its node as a bullet.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule | What It Checks |
| --- | --- |
| `workflow-tree.point-count` (Rules · Gate) | Give each Workflow Tree node 5 points or fewer. |
| `workflow-tree.title-case` (Rules · Gate) | Write each Workflow Tree node title in Title Case. |
| `workflow-tree.title-length` (Rules · Gate) | Keep each Workflow Tree node title to 3 to 7 words. |
| `workflow-tree.title-plain` (Rules · Gate) | Keep commit hashes, dates, slash paths, and branch refs out of Workflow Tree node titles. |
| `workflow-tree.point-repeats` (Rules · Advise) | Never repeat the node title or a point of a parent node in a Workflow Tree point. |
| `workflow-tree.point-title-case` (Rules · Advise) | Write each Workflow Tree point in Title Case. |

Group pages by the questions readers need to answer. Aim for 3 levels. Level 5 and deeper produce a warning without blocking a save.

## Structure

Each folder holds one page in `doc.json` and any files that belong to it. The folder path gives the page its address.

```
10-domain/  # L1 parent bundle covering one top-level domain
├── 10-section/  # L2 section bundle grouping up to 9 children
│   ├── 10-concept/  # L3 default leaf bundle owning one coherent idea
│   │   ├── diagram.canvas.json  # Optional canvas sidecar owned by a block
│   │   ├── doc.json  # Validated block tree and rich text
│   │   └── flow.seq.json  # Optional sequence sidecar owned by a block
│   ├── 20-sub-group/  # L3 group for related checks
│   │   ├── 10-first-leaf/  # L4 measurements for the parent decision
│   │   │   └── doc.json  # Validated block tree at L4
│   │   ├── 20-second-leaf/  # L4 simulation for a different reader question
│   │   │   └── doc.json  # Validated block tree at L4
│   │   └── doc.json  # Decision and links to the checks that support it
│   └── doc.json  # Section answer, visual and links to detail
└── doc.json  # Domain answer and links to sections
```

## The Depth Ladder

Use levels 1 to 3 (L1 to L3) for the main path. Use L4 for a separate task, such as checking the measurements behind a decision.

```
L1 Domain [overview] — Main answer and links to sections
↓ links to
── Choose the section for the reader’s task ──
L2 Section [group] — Section answer and visual
↓ groups pages
── Group by reader task. Keep up to 9 siblings. ──
L3 Concept [target] — One question and the decision it supports
↓ links to evidence
── Use L4 for a distinct reader task ──
L4 Detail [recommended limit] — Supporting data or method
```

Each corpus declares one L1 organizing axis under Layout Patterns, and code-bound corpora link owning pages directly to source files under optional Code Mapping.

## What Belongs on the Top Page

What must someone reading this document or plan understand, decide or do? What else must an agent know to reproduce or audit the result? If one short page answers both questions, keep it whole.

Keep the decision, the visual that explains it and any open risk together on the top page. Include the numbers that change the decision. When agents use detailed tables, exact inputs and sources mainly for verification, group them by topic on linked child pages.

```
10-forecast/  # Cash forecast example. The $400 transfer is unnecessary. Paying on Tuesday risks a late fee.
├── 10-balances/  # Daily balances for agents to reproduce the chart.
├── 20-bill/  # Source for the $900 withdrawal on Tuesday.
└── doc.json  # The chart shows at least $100 on hand before any late fee.
```

Explain the purpose of each child page in one sentence as you link to it. Link each child back to the specific figure or decision it supports. See What Each Reader Needs for how an agent checks the forecast.

## The Rule

Five rules govern how bundles form, split, and stay valid across every corpus.

- **Bundle Per Folder**

  - Every page is a folder holding `doc.json` plus any owned sidecars or assets, never a bare markdown file.

  - The folder path is the document's address, and the bundle inside is its persisted state.

- **Parent Pages**

  - Give the parent its own answer and visual. Link each child where its question arises.

  - Keep one child if it serves a different reader task.

- **Depth Warning at L5 and Deeper**

  - Keep L1 Domain, L2 Section, and L3 Concept as the default navigation depth.

  - Use L4 for supporting detail even when the parent has only one child.

  - If `tree.max-depth` flags a numbered branch, merge levels that only point to the next page. Keep a level that answers a distinct reader question.

- **Group by Reader Task**

  - If a folder has more than 9 siblings, group them by reader task. See Numbering.

  - Single-child warnings flag a chain of single children or a parent under 80 words with no visual. Merge a parent that only links to its child, but keep one that answers a separate question.

  - The `tree_health` report lists `tree.sibling-cap`, `tree.single-child` and `tree.max-depth` warnings. Check it with `docs_tree` or `docs_check`.

- **One Canonical Home**

  - Give every concept and cross-cutting topic one owning bundle, and link to it from everywhere else.

  - Never scatter partial copies of the same rule across multiple folders.

## Why

This layout keeps large corpora fast to navigate and safe for concurrent tools.

- **One Validated Write Authority**

  - Agents and tools read and edit bundles through `docs-mcp`, `docs-cli`, or the docs server, never by editing `doc.json` or sidecars directly on disk.

  - Routing every write through one authority enforces schema checks, hash preconditions, and backlink updates on every save.

- **Progressive Disclosure**

  - A reader loads only the level the task requires.

  - A parent page shows which child answers the next question.

- **A Clear Place for Everything**

  - The tree answers both where an existing concept lives and where a new page belongs.

  - Humans and agents follow the same explicit hierarchy instead of guessing.

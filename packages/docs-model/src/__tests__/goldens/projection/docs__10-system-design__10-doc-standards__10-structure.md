Every docs-system corpus organizes content as a tree of bundle folders targeting three levels (L1 to L3) with L4 as the maximum depth. Each folder holds a validated `doc.json` file alongside any local sidecars and assets. This page defines universal bundle anatomy, the L1 to L4 depth ladder, folder rules, and live `tree_health` checks.

## Structure

A bundle folder is both the document's address and its storage unit. Every section folder carries its own parent bundle so readers can scan a domain before opening a leaf.

```
10-domain/  # L1 parent bundle covering one top-level domain
├── 10-section/  # L2 section bundle grouping up to 9 children
│   ├── 10-concept/  # L3 default leaf bundle owning one coherent idea
│   │   ├── diagram.canvas.json  # Optional canvas sidecar owned by a block
│   │   ├── doc.json  # Validated block tree and rich text
│   │   └── flow.seq.json  # Optional sequence sidecar owned by a block
│   ├── 20-sub-group/  # L3 sub-bundle added when an L2 folder crosses 9 siblings
│   │   ├── 10-first-leaf/  # First L4 maximum-depth leaf under the split sub-bundle
│   │   │   └── doc.json  # Validated block tree at maximum depth L4
│   │   ├── 20-second-leaf/  # Second L4 leaf so the sub-bundle never holds one child
│   │   │   └── doc.json  # Validated block tree at maximum depth L4
│   │   └── doc.json  # Sub-bundle overview indexing its L4 children
│   └── doc.json  # Section scope and one-line child index
└── doc.json  # Domain abstract and links to immediate sections
```

## The Depth Ladder

The universal tree targets L1 to L3 for default navigation and caps depth at L4 when a folder splits over 9 siblings. Each level narrows scope so a reader descends only where the task lives.

```
L1 Domain [abstract] — Top-level bundle summarizing scope and L2 sections
↓ indexes
── Descend only into the section that owns the active task ──
L2 Section [group] — Folder bundle introducing up to 9 immediate L3 children
↓ splits >9 into L3 sub-bundles
── Split at about 3 children, collapse at 1, cap at 9 ──
L3 Concept [target] — Default leaf, or L3 sub-bundle from an L2 split
↓ groups L4 leaves
── When an L2 split creates an L3 sub-bundle, leaves stop at L4 ──
L4 Leaf [max] — Maximum-depth leaf bundle under a split L3 sub-bundle
```

Each corpus declares one L1 organizing axis under Layout Patterns, and code-bound corpora link owning pages directly to source files under optional Code Mapping.

## What Belongs on the Top Page

What must someone reading this document or plan understand, decide or do? What else must an agent know to reproduce or audit the result? If one short page answers both questions, keep it whole.

Keep the decision, the visual that explains it and any open risk together on the top page. Include the numbers that change the decision. When agents use detailed tables, exact inputs and sources mainly for verification, group them by topic on linked child pages.

```
10-forecast/  # Skip the $400 transfer. Check for a late fee.
├── 10-balances/  # Reproduce the chart from the daily balance table.
├── 20-bill/  # Check the source for the $900 withdrawal on Tuesday.
└── doc.json  # Chart how a Tuesday withdrawal keeps at least $100 on hand.
```

Explain the purpose of each child page in one sentence as you link to it. Link each child back to the specific figure or decision it supports. See What Each Reader Needs for how an agent checks the forecast.

## The Rule

Five rules govern how bundles form, split, and stay valid across every corpus.

- **Bundle Per Folder**

  - Every page is a folder holding `doc.json` plus any owned sidecars or assets, never a bare markdown file.

  - The folder path is the document's address, and the bundle inside is its persisted state.

- **Parent Doc as Abstract**

  - A section folder is itself a document that introduces its immediate children, one level deep, one line each.

  - Write an abstract instead of a bare title list so a reader understands the section before descending.

- **L3 Target, L4 Maximum**

  - Keep L1 Domain, L2 Section, and L3 Concept as the default navigation depth.

  - Use L4 only when a crowded folder crosses the cap of nine siblings, and never nest deeper than L4.

  - No catalog or reference tree receives an unbounded depth exemption. Branches deeper than L4 trigger `tree.max-depth`.

- **Split at Three, Collapse at One**

  - Promote a topic into a folder at about three pages, and split any folder that crosses the cap of nine siblings in Numbering.

  - Collapse any numbered folder that holds only its parent page and one child back into a single leaf page.

  - Live `tree_health` checks (`tree.sibling-cap`, `tree.single-child`, and `tree.max-depth`) report violations on `docs_create`, `docs_move`, `docs_tree`, and `docs_check`.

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

  - Each parent abstract rules child folders in or out, avoiding scattered searches across unrelated pages.

- **A Clear Place for Everything**

  - The tree answers both where an existing concept lives and where a new page belongs.

  - Humans and agents follow the same explicit hierarchy instead of guessing.

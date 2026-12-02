System design defines the contracts for organizing documentation, projecting and editing canonical state, hosting project corpora, and versioning product releases. Its eight sections give each architectural contract one primary home.

## Role in the Layered Layout

This repository uses the Layered layout because one protocol spans multiple packages, as Layout Patterns describes. Within this corpus, `10-system-design` holds the stable protocol and architecture contracts that `30-implementation` realizes in shipped packages. Doc Standards defines the numbering, linking, code mapping, and style gates that keep this corpus coherent.

## How the Eight Sections Connect

The eight system design sections stack into three tiers, from canonical block state at the base up to reader surfaces and multi-machine hosting.

```
Hosting and Releases
  Central Docs Service [70] — One daemon, project routing, signing, auto-updates
  Hub and Clients [80] — Central hub on services-01 and machine clients
  Product Versioning [60] — Independent release, schema, and build identities
↓ serves corpora and versions
── Clients read and write only through validated server APIs. ──
Surfaces and Standards
  Translation Layer [20] — Human workbench, MCP tools, and CLI over one state
  Editor Design [50] — Workbench chrome, interactions, and visual system
  Doc Standards [10] — Corpus layers, numbering, linking, and style gates
↓ projects and checks
── Surfaces never edit raw JSON. Every write is a typed op. ──
Canonical Core
  Data Model [30] — Normalized doc.json tree, ops, hashes, annotations
  Block Vocabulary [40] — Closed catalog of 23 typed blocks in 14 families
```

## Section Contracts

Each section owns one architectural boundary and links to its child contracts.

**System design sections**

| Section | Primary Contract | Builds On |
| --- | --- | --- |
| Doc Standards | Corpus layers, structure, numbering, linking, and style gates | 00-foundation |
| Translation Layer | Human and agent projections, write authority, and symmetry | Data Model, Block Vocabulary |
| Data Model | Document tree, block contract, annotations, hashing, ops, change-sets | Canonical schema invariants |
| Block Vocabulary | Closed catalog of 23 block types across 14 component families | Data Model |
| Editor Design | Workbench reading surface, editing interactions, style rail, visual tokens | Translation Layer, Block Vocabulary |
| Product Versioning | Independent release versions apart from build, schema, and signing IDs | Package boundaries |
| Central Docs Service | Single daemon process, project routing, request signing, auto-updates | Data Model, Product Versioning |
| Hub and Clients | Central server on services-01 and the clients that reach it | Central Docs Service |

Each tier links directly to its section contract pages.

- **Canonical Core**

  - Data Model and Block Vocabulary define canonical document state and the 23 registered block types.

- **Surfaces and Standards**

  - Doc Standards, Translation Layer, and Editor Design govern corpus organization, dual-surface projections, and workbench editing.

- **Hosting and Releases**

  - Product Versioning, Central Docs Service, and Hub and Clients govern release identities, daemon hosting, and multi-machine access.

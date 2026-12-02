These standards define the universal rules that govern every docs-system corpus and the software mapping discipline built on top of them. Universal protocol and quality rules cover bundles, tree depth, numbering, linking, layout axis choice, purpose, and lint gates. Software repositories add Code Mapping and Decisions on top of their chosen Layout Patterns axis without weakening any universal rule.

## Three Layers of Guidance

Every corpus shares the universal protocol, quality gates, and one declared L1 layout pattern, and software corpora add code-mapping rules. Blue marks protocol rules, green marks quality gates, and purple marks layout and code-mapping conventions.

```
Universal Block & Tree Protocol [core] — Bundles, L1 to L3 target (L4 max), 9-cap, refs
↓ verified by
── Every write passes schema validation through MCP, CLI, or server ──
Quality & Style Gates [checks] — Document purpose, authoring lints, STE style
↓ organized by
── Every corpus keeps universal gates across any layout axis ──
Layout Patterns & Code Mapping [conventions] — One declared L1 axis, source boundary, decision entries
```

## Enforcement Index

This table lists each standard under Doc standards in tree order, its scope, and its current or proposed enforcement mechanism. The Style Guide rules live separately in the appendix.

**Doc standards scope and enforcement**

| Standard | Scope | Enforced by |
| --- | --- | --- |
| Structure | Universal | Schema checks, authoring lints, and `tree_health` |
| Numbering | Universal | `tree_health` checks (`docs_create`, `docs_move`, `docs_tree`, `docs_check`) |
| Cross-doc linking | Universal | `docs links check` and move rewrite |
| Layout Patterns | Universal | Manual review |
| Code Mapping and Decisions | Software corpora | Manual review |
| Document Purpose | Universal | Editorial review |
| Authoring Lints | Universal | `docs_check` and lint engine |
| Style Enforcement | Universal | `docs style` pipeline (proposed) |

## The Standards

Each standard owns one concern. Every page shows the structure, states the rule, and explains why it holds.

- **Universal Structure and Linking**

  - Structure

    - Bundle folders, L1 to L3 target (L4 max), parent abstracts, and split thresholds.

  - Numbering

    - Tens-first prefixes, the 9-sibling cap, and host-managed slug scope.

  - Cross-doc linking

    - Typed doc and source references, backlink tracking, and restraint rules.

- **Universal Quality and Style**

  - Document Purpose

    - One primary reader purpose per page within the existing corpus structure.

  - Authoring Lints

    - Shared rule ownership, draft and completion gates, and required versus warning findings.

  - Style Enforcement

    - Proposed pipeline that primes writers with STE and verifies pages in tiers.

  - Show the Shape (Style Guide)

    - Shape-to-block routing table from plain lists to native typed blocks.

- **Layout and Code Mapping**

  - Layout Patterns

    - One declared L1 axis, voluntary patterns versus enforced host profiles, four example patterns, and Layered mechanics.

  - Code Mapping and Decisions

    - Layout-neutral source boundary, Decision / Why / Applies to entries, conform-or-propose, and lazy accretion.

## Why

Shared rules let many humans and agents edit the same corpus without drifting into conflicting layouts.

- **One Canonical Home**

  - When ten or more agents edit a corpus, every concept needs one predictable address.

  - Separating universal protocol rules from a corpus's chosen layout pattern keeps that address scheme consistent across projects.

- **Reasoning Travels With Decisions**

  - A reader can re-derive what exists from the artifact, but not why it exists.

  - Recorded reasoning helps returning humans onboard fast and stops agents from overturning deliberate choices.

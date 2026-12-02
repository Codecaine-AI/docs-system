Every docs-system corpus chooses one L1 organizing axis for its root folders instead of forcing one fixed tree on every domain. A voluntary layout pattern guides that choice, while an enforced host profile fixes the tree in server code. This page states the universal placement rule, compares four example layout patterns, defines the Layered mechanics, and explains why one clear axis prevents drift.

## Structure

Four common L1 layout patterns show how different domains organize their root folders. These four patterns are examples rather than a closed list, so a corpus can define another axis when its domain requires one.

**Example L1 layout patterns**

| Pattern | Root Shape | Best Fit | Examples |
| --- | --- | --- | --- |
| Layered | `00-foundation`, `10-system-design`, optional `20-agents`, `30-implementation`, optional `40-89` guides, `90-specs`, and `99-appendix` | One stable contract spans multiple packages or implementations | `docs-system` |
| Pipeline | `10-overview`, stage bundles, and `95-run-and-deploy` bookends | Each stage contract, model or algorithm choice, and code pointer changes together | `piece-finder` |
| Concept Arc | Sequential concept bundles with optional trailing `90-implementation` | Single-system apps and conceptual models read in sequence | `knowledge-system`, `meal-planning` |
| Phase | Chronological phases or physical build stages | Time-bounded workflows, physical builds, and phased investigations | Knowledge Sessions, `gaze-desk` |

> **Voluntary Pattern Versus Host Profile** — A voluntary layout pattern is an authoring choice declared on the root page. An enforced host profile fixes required folders in server code, such as Knowledge Sessions enforcing `10-align` through `60-report`.

## The Rule

Four universal rules govern root layout choice across every docs-system corpus.

- **Pick One L1 Axis**

  - Choose one organizing axis at the corpus root and declare it on the root or overview page.

  - Never mix a second organizing axis into the same root level.

- **Record Once on the Narrowest Owner**

  - Record each contract, code map, and decision entry once on the narrowest owning page on that axis.

  - Link to that owning page from other affected pages using Cross-doc linking.

- **Separate Voluntary Patterns From Host Profiles**

  - Treat a layout pattern as a declared convention chosen to fit the domain.

  - Follow the server contract when a host enforces a fixed profile, and let that server own the required slots.

- **Keep Code-Mapping Rules Layout-Neutral**

  - Every software corpus follows the same source boundary and decision-entry format regardless of its L1 layout.

  - See optional Code Mapping for direct source-link rules that apply across any code-bound layout.

## Layered Pattern Mechanics

A corpus that chooses the Layered pattern splits stable intent from volatile code across four descending tiers. Foundation changes rarely, system design tracks behavior, optional agents hold agent contracts, and implementation maps the current code.

```
00-foundation [intent] — Core idea behind the system and why it exists
↓ anchors
── Changes rarely and anchors every design contract below ──
10-system-design [behavior] — Implementation-agnostic contracts and behavior
↓ governs
── Never links down to implementation or embeds code details ──
20-agents [optional] — Agent definitions, context, tools, outputs, and ownership
↓ directs
── Omit when the corpus has no participating agents ──
30-implementation [mapping] — How current code realizes design and key choices
```

On disk, a Layered corpus places these tiers at the root alongside optional guide tiers and the appendix.

```
00-foundation/  # Core intent and principles every change compares against
10-system-design/  # Implementation-agnostic behavior and contracts
20-agents/  # Optional agent definitions, tools, context, and outputs
30-implementation/  # Shallow mirror of top-level source directories
40-guides/  # Optional non-normative procedural guide tier (40 to 89)
90-specs/  # Optional working specs and active proposals before adoption
99-appendix/  # Style guides, glossaries, and reference material
```

Three extra rules apply when a corpus adopts the Layered pattern.

- **Optional Agents Tier**

  - Include `20-agents` only when the system defines participating agents with distinct tools, context, and outputs.

  - Omit `20-agents` when no agent contracts exist so the root never carries an empty tier.

- **Extension Guide Tiers (40 to 89)**

  - Declare numbered root tiers from 40 through 89 for procedural guides, use 90-specs for working proposals before adoption, and reserve 99-appendix for style and reference material.

  - Announce the tier as a guides tier on its parent page and link up to normative tiers instead of restating contracts.

  - Keep point-in-time reports and run logs out of guides tiers.

- **Upward Governed-By Links**

  - Link one-way up from `30-implementation` area pages to the `10-system-design` pages that constrain them.

  - Never link down from `10-system-design` into `30-implementation`, and follow every restraint rule in Cross-doc linking.

## Why

Declaring one L1 axis keeps documentation predictable without forcing unrelated domains into one rigid template.

- **One Predictable Address Per Axis**

  - When many humans and agents edit one corpus, a declared root axis tells every author where a new page belongs.

  - Mixing two root axes creates duplicate homes and forces readers to search both branches for one answer.

- **Fit Structure to Rate of Change**

  - Multi-package contracts stay clear when `10-system-design` stays separate from `30-implementation`.

  - Stage pipelines stay accurate when each stage owns its contract and code pointers together.

- **Voluntary Patterns Stay Honest**

  - Distinguishing authoring patterns from server-enforced profiles stops teams from treating an unverified folder convention as a hard platform rule.

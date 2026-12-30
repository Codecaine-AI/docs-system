These standards define the universal rules that govern every docs-system corpus and the optional code linking built on top of them. Universal protocol and quality rules cover bundles, tree depth, numbering, linking, layout axis choice, and lint gates. Corpora tied to a codebase can add Code Mapping on top of their chosen Layout Patterns axis without weakening any universal rule.

## Three Layers of Guidance

Every corpus shares the universal protocol, quality gates, and one declared L1 layout pattern, while code-bound corpora can add typed source links. Blue marks protocol rules, green marks quality gates, and purple marks layout and optional code-linking conventions.

```
Universal Block & Tree Protocol [core] — Bundles, up to 9 siblings, depth warning at L5 and deeper
↓ verified by
── Every write passes schema validation through MCP, CLI, or server ──
Quality & Style Gates [checks] — Authoring lints, STE style, visual standards
↓ organized by
── Every corpus keeps universal gates across any layout axis ──
Layout Patterns & Code Mapping [conventions] — One declared L1 axis, optional typed code links
```

## Enforcement Index

This table lists each standard under Doc standards in tree order, its scope, and its current or proposed enforcement mechanism. Writing and prose-style rules live in the `docs_begin` authoring guide and in Writing Lints and Checks.

**Doc standards scope and enforcement**

| Standard | Scope | Enforced by |
| --- | --- | --- |
| Structure | Universal | Schema checks, authoring lints, and `tree_health` |
| Numbering | Universal | `tree_health` checks (`docs_create`, `docs_move`, `docs_tree`, `docs_check`) |
| Cross-doc linking | Universal | `docs links check` and move rewrite |
| Layout Patterns | Universal | Manual review |
| Code Mapping | Optional (code-bound corpora) | `docs links check` and `code_links` |
| Lints and Checks | Universal | `docs_check` and lint engine |
| Lints and Checks / Style Enforcement | Universal | STE rules and rewrite guardrails |
| Lints and Checks / Writing Lints and Checks | Universal | block-choice and corpus-contract CI tests |

## The Standards

Each standard owns one concern. Every page shows the structure, states the rule, and explains why it holds.

- **Universal Structure and Linking**

  - Structure

    - Group pages by reader task. Aim for L1 to L3 and check warnings at L5 and deeper.

  - Numbering

    - Tens-first prefixes, the 9-sibling cap, and host-managed slug scope.

  - Cross-doc linking

    - Typed doc and source references, backlink tracking, and restraint rules.

- **Universal Quality and Style**

  - Lints and Checks

    - Shared rule ownership, draft and completion gates, and required versus warning findings.

    - Writing Lints and Checks covers Rules-first design, eval thresholds, and the playbook for adding new block checks.

  - Style Enforcement

    - Proposed pipeline that primes writers with STE and verifies pages in tiers.

  - Block Choice Map (block-choice.ts)

    - Shape-to-block routing table from plain lists to native typed blocks.

- **Layout and Code Mapping**

  - Layout Patterns

    - One declared L1 axis, voluntary patterns versus enforced host profiles, four example patterns, and Layered mechanics.

  - Code Mapping

    - Optional direct links from docs to repo-relative source files, exported symbols, and lines.

## Why

Shared rules let many humans and agents edit the same corpus without drifting into conflicting layouts.

- **One Canonical Home**

  - When ten or more agents edit a corpus, every concept needs one predictable address.

  - Separating universal protocol rules from a corpus's chosen layout pattern keeps that address scheme consistent across projects.

- **Reasoning Travels With Decisions**

  - A reader can re-derive what exists from the artifact, but not why it exists.

  - Recorded reasoning helps returning humans onboard fast and stops agents from overturning deliberate choices.

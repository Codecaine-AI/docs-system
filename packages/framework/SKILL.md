---
name: docs-framework
description: Agent skill for authoring, navigating, and maintaining structured documentation (Foundation, System Design, Agents, Implementation). Use when reading docs/ to understand the codebase, or when writing or maintaining documentation.
---

# Purpose

Author, navigate, and maintain the `docs/` corpus. Determine your intent, load the matching cookbook entry, execute its steps.

## Instructions

- Based on your intent (navigate, produce, or maintain), follow the `Cookbook` to load the appropriate workflow.
- All documentation output goes to `docs/`.
- Read docs only through the docs CLI (`docs render <path>`, `docs grep <term> [path-prefix]`). Never read `doc.json` directly.

## Workflow

1. Determine your intent (navigate, produce, maintain)
2. Follow the `Cookbook` to load the appropriate entry point
3. Execute the workflow steps from the loaded cookbook file

## Cookbook

### Navigate

- IF: You need to research, understand the codebase, or find where something is handled
- THEN: Read and execute: `10-cookbook/10-navigate.md`
- EXAMPLES:
  - "How does authentication work?"
  - "Where is error handling implemented?"
  - "What components use the API client?"

### Produce

- IF: You need to create new documentation for a feature, component, or significant addition
- THEN: Read and execute: `10-cookbook/20-produce.md`
- EXAMPLES:
  - "Document the new payment module"
  - "Create docs for the authentication system"
  - "Add documentation for the API endpoints"

### Maintain

- IF: You need to fix, update, refactor, or check alignment of existing documentation
- THEN: Read and execute: `10-cookbook/30-maintain.md`
- EXAMPLES:
  - "Update docs after refactoring auth"
  - "Check if docs are in sync with code"
  - "Fix outdated documentation"

---

## Architecture

### Documentation Output (`docs/`)

```
docs/
├── 00-foundation/       # Intent — what this is and why
├── 10-system-design/    # System behavior and structural decisions, by concept
├── 20-agents/           # Agents involved in the system and their definitions
├── 30-implementation/   # Current codebase — maps design to code and explains key choices
└── 40-guides/           # Workflows, recipes, and operator guides
```

Each doc is a `doc.json` block bundle in its own folder (e.g. `10-authentication/` containing `doc.json`). Read and write docs through the docs CLI (`docs render <path>`, `docs grep <term>`) and the workbench editor — never by reading `doc.json` directly.

### This Skill

Fetch sub-files via `skill_read({ skill: "docs-framework", file: "<key>" })`:

```
docs-framework/
├── 10-cookbook/       # Intent-based entry points
└── 30-workflows/      # Interview scripts (foundation, design, codebase)
```

## Where the Why Lives

This skill is operational: it says what to do. The canonical standards — rule, setup, and rationale together — live in the host corpus:

- `docs/10-system-design/10-doc-standards/` — six flat standards: the universal protocol standards (structure, numbering, cross-doc linking, and lints and checks including `20-writing-lints` and `10-style-enforcement`) plus the opt-in layout-patterns (`40-layout-patterns`) and code-mapping (`50-code-mapping`) standards for software repositories; the TypeScript style rules and block-choice map live in `packages/docs-model/` and `packages/docs-style/`
- `docs/00-foundation/00-manifesto` — the intent: human-AI communication protocol for intent transfer across software, physical builds, plans, and research; docs are the durable artifact and code or builds are their projection

This skill no longer carries operational copies of the standards. Agent contexts render them directly from the corpus (agent contexts load `10-doc-standards` through the agent markdown projection), so a standard changes in exactly one place: its corpus doc.

## Reference

| Topic | Location |
|-------|----------|
| Universal protocol standards (canonical) | `docs/10-system-design/10-doc-standards/` (host corpus) |
| Layout patterns and code mapping (opt-in) | `docs/10-system-design/10-doc-standards/40-layout-patterns/` and `50-code-mapping/` (host corpus) |
| Intent and philosophy | `docs/00-foundation/00-manifesto` (host corpus) |
| State model and agent surface | `docs/10-system-design/20-translation-layer` (host corpus) |
| Block vocabulary and component actions | `docs/10-system-design/40-block-vocabulary` (host corpus) |
| Interview scripts | `30-workflows/` |

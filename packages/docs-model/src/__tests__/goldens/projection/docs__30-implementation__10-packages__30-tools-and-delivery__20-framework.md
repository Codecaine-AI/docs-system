This skill package holds operational cookbooks and interview workflows that guide AI agents through navigating, creating, and updating a corpus. Source lives in packages/framework.

## Governed By

Two design pages govern the rules and rendering surface that this skill directs agents to use.

- Doc Standards holds the canonical authoring rules that the skill references instead of copying.

- Agent Surface defines the CLI read and search contract that every cookbook step uses.

## Decisions

### Content-Only Package Layout

The package ships Markdown instructions only, with zero TypeScript code, runtime dependencies, or build steps. Every file is plain text so any agent harness loads it directly.

```
packages/framework/
├── 10-cookbook/
│   ├── 00-overview.md  # Cookbook overview of corpus tiers and editing rules
│   ├── 10-navigate.md  # Workflow for researching and finding answers in docs/
│   ├── 20-produce.md  # Workflow for drafting new documentation bundles
│   └── 30-maintain.md  # Workflow for auditing and updating existing docs
├── 30-workflows/
│   ├── 30-interview-foundation.md  # Interview script for Foundation docs
│   ├── 35-interview-design.md  # Interview script for System Design docs
│   └── 40-interview-codebase.md  # Interview script for Implementation docs
├── SKILL.md  # Skill manifest, intent routing table, and links to corpus standards
└── package.json  # Workspace package metadata for @codecaine-ai/docs-framework-skill
```

### Single Authority and Stable Addressing

Three structural rules keep the skill synchronized with the corpus and usable across harnesses.

- The skill states procedural steps only and points agents to Doc Standards so rules change in one place.

- Sub-files keep stable relative keys under `10-cookbook/` and `30-workflows/` for `skill_read` lookups.

- Packaging the skill alongside workspace packages in Packages lets agents and code ship updates together.

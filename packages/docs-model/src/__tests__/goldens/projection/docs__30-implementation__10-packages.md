Structural decisions for the workspace package cut: how the docs system's code divides into packages and why the walls sit where they do. Source: `packages/` and `external/`.

## Governed By

System design owns the contracts these packages implement. The package cut only decides where the implementations live.

## Decisions

### Package lines are dependency firewalls

- A package boundary sits where a consumer must not inherit Effect UI, TipTap, filesystem, SQLite, HTTP policy, or external editor engines together. Imports stay one-way so host code never flows back into a reusable package.

- Why: Directory organization follows dependency permission, not feature grouping. A feature-shaped cut was rejected because it lets one consumer's runtime and host policy leak into every other consumer of the shared code.

- Applies to: `packages/*`, `external/`, including every future package and external mount.

### Four load-bearing walls, downward dependency chain

- Runtime walls separate pure model and style packages (`docs-model`, `docs-style`), Node server and tool packages (`docs-index`, `docs-server`, `docs-cli`, `docs-mcp`, `docs-publish`), the browser viewer (`docs-viewer`), and the deliverable host (`docs-workbench`).

- Collapsing a wall forces consumers to carry a runtime they cannot use. The model in a browser bundle would drag Bun I/O, and the viewer in a server would drag Effect UI and TipTap.

- Applies to: `packages/*`, `package.json`. A new package must land inside exactly one wall, and a new dependency edge must point downward.

### docs-index stays separate from docs-server

- Decision: Derived link analysis lives in its own Bun package with no HTTP surface and no binary. The server and the CLI consume it as a library.

- SQLite forces server-side placement, not a separate package. Keeping docs-index separate lets link checks and maintenance scripts run without constructing docs-server.

- Applies to: `packages/docs-index`, `packages/docs-server`. Future derived-state services follow the same HTTP-free library shape.

### docs-cli stays separate from docs-workbench

- Decision: The executable command surface is its own leaf package; its `serve` and `export` commands lazy-load the runnable app.

- Why: Command-only use (render, search, migration, integrity) must be scriptable without starting the browser stack. Merging the CLI into the workbench was considered, since the CLI already depends on it and no runtime incompatibility separates them, and rejected to preserve a named executable surface whose install graph stays deliberate for command-only callers.

- Applies to: `packages/docs-cli`, `packages/docs-workbench`. Future app-shaped capability loads lazily behind a command.

### framework is a runtime-optional workspace package

- Decision: The methodology manual, templates, and agent skill ship as a workspace package that contributes no runtime code. No running package imports it.

- Workspace packaging makes the framework manual resolvable, versionable, and linkable into host repos. The boundary names a delivery unit rather than a runtime wall.

- Applies to: `packages/framework`, including any future content-only package.

### External Submodules Mount Under `external/`

- Decision: Independently owned projects mount as git submodules under `external/`, never `packages/`. The docs system consumes them only through narrow model and host seams.

- The layout records ownership. Moving an external project into `packages/` would assign its engine and editor to docs-system.

- Applies to `external/` and `.gitmodules`, which mount five submodules: annotations, canvas, sequence, design-system, and prompt-kit. Seam rules live on External Canvas and Sequence.

### import-boundaries.test.ts is the enforcement mechanism

- The repo-root `import-boundaries.test.ts` enforces package walls. It blocks host-app imports from reusable roots, blocks Effect UI and TipTap from docs-model, and limits Canvas and Sequence imports in docs-model to agent-schema leaves.

- Why: The pure-model wall and the host boundary are load-bearing enough to be machine-checked; relying on manifests and code review alone was rejected. Manifests and review still carry the remaining server/browser direction.

- Applies to: `import-boundaries.test.ts`, `package.json`, `packages/*`. Every future package joins the scoped suite.

## Package Roster

**Workspace Packages and External Submodules**

| Package | Role |
| --- | --- |
| `docs-model` | Dependency-pure format authority: schemas, ops, component registries, validation, and agent rendering. |
| `docs-style` | Prose-style rule engine, judge integration, and sweep reports. |
| `docs-index` | Bun and SQLite derived backlinks index, reference matching, and safe path confinement. |
| `docs-server` | Embeddable mutation authority, HTTP routes, SSE live updates, proposals, change sets, and history. |
| `docs-viewer` | Browser-pure Effect UI and TipTap renderer and editor with injected DocsBackend and embed seams. |
| `docs-workbench` | Runnable Bun server, Vite Effect UI SPA, Style Rail, PDF export, and Electron wrapper. |
| `docs-cli` | Scriptable CLI for render, grep, links, audit, style, serve, export, migrate, and code-theme. |
| `docs-mcp` | MCP server connecting external coding agents to the Docs store and authoring guidance. |
| `docs-publish` | Build-time HTML publisher (Effect UI HtmlServer), draft editor bundle, and theme head generator. |
| `framework` | Runtime-optional authoring methodology, templates, and agent skill. |
| `external/*` | Five git submodules: annotations, canvas (with text-measure), sequence, design-system, and prompt-kit. |

Docs MCP connects external coding clients to the Docs store and shares maintained authoring guidance.

# docs-system

`docs-system` (`Codecaine-AI/docs-system`) is a human-AI communication protocol for intent transfer across software systems, physical builds, plans, and research.

Every document is a normalized, ID-keyed tree of **24 closed typed blocks** stored on disk as a `doc.json` bundle. Neither reader works in raw JSON directly. One canonical tree renders to two equal surfaces:

- **Human surface** — an interactive visual reader and editor with diagrams, structured tables, state shapes, inline annotations, and bounded theming.
- **Agent surface** — compact deterministic Markdown paired with rendered visuals, typed mutation tools, and automated style/structural gates.

Every write from the browser editor, MCP tools, or CLI flows through one validated server authority with schema checks, optimistic revision hashes, draft locks, and undo.

---

## Core Concepts

- **One artifact, two native surfaces.** Humans grasp structure spatially; agents operate in structured, deterministic text. One canonical `doc.json` block tree serves both without forcing either reader through flat Markdown walls.
- **24 closed typed blocks.** Every block type in `DOC_BLOCK_TYPES` owns its schema, typed actions, human renderer, agent renderer, and theme controls:
  - *Text and media:* `paragraph`, `heading`, `list-item`, `callout`, `divider`, `image`, `image-grid`, `video`, `html` (sandboxed escape hatch), `app-embed`
  - *Code:* `code`, `pseudocode`
  - *Trees and paths:* `file-tree`, `file-explorer`, `call-stack`, `component-tree`
  - *Structured reference:* `structured-table`, `state-shape`, `interaction-surface`
  - *Flow and diagrams:* `process-outline`, `stack`, `sequence`, `workflow-tree`, `canvas`
  - *Charts:* `chart`
- **Six flat standards.** Universal protocol standards (`structure`, `numbering`, `cross-doc-linking`, `layout-patterns`, `authoring-lints`) apply to any corpus. Corpora tied to a codebase can also opt into `code-mapping` for direct typed source links.
- **MCP primary, CLI companion.** Agents read, edit, and verify corpora primarily through the **Docs MCP** server (`docs-mcp`), which serves pinned authoring guidance, enforces style and sequence gates, and executes typed block edits. The **`docs` CLI** (`docs-cli`) is the local companion for rendering, searching, link checking, structural auditing, style sweeps, Markdown migration, serving, and static export.

---

## Package Map

### Workspace packages (`packages/`)

| Package | Role |
|---|---|
| [`packages/docs-model`](packages/docs-model) | Pure TypeScript, zero React, zero I/O. The `doc.json` schema for all 24 typed block types, component manifests and typed actions, the pure mutation engine (`applyOp` with inverses), Markdown projection (`projectToMarkdown`, Markdown-to-delta), annotation schemas, authoring lints, and shared guidance assembly. |
| [`packages/docs-style`](packages/docs-style) | Prose-style rule engine and CLI (`docs style lint\|sweep\|report\|stage`) enforcing the Simplified Technical English (STE) writing profile, vocabulary rules, and automated judgment gates. |
| [`packages/docs-index`](packages/docs-index) | `bun:sqlite`-backed backlinks index (`<docsRoot>/.index/`, gitignored and rebuildable), reference matching, `move-doc` with inbound reference rewriting, and path-confinement helpers. |
| [`packages/docs-server`](packages/docs-server) | Embeddable mutation authority. `createDocsStore(docsRoot)` provides per-path mutexed atomic writes, TTL draft locks (HTTP 423 on conflict), an inverse-op undo ledger, and SSE change events. `createDocsRoutes(store)` exposes the `/api/*` Elysia route table with `expected_hash` optimistic concurrency (HTTP 409 on staleness). |
| [`packages/docs-viewer`](packages/docs-viewer) | Embeddable React UI: `DocBlockRenderer` across all 24 block types, TipTap-based in-place editor (slash menu, reference chips, link authoring, media drop), Plannotator-style annotations, `DocTargetingLayer`, and the `DocsClientProvider` seam for host integration. |
| [`packages/docs-workbench`](packages/docs-workbench) | Runnable browser and Electron workbench app (`docs serve`) plus static-site export (`docs export`) and PDF/ZIP export. Connects to the installed central service by default or runs isolated with `--standalone`. |
| [`packages/docs-mcp`](packages/docs-mcp) | Primary agent interface: local stdio MCP server and authenticated loopback daemon exposing workspace discovery (`docs_capabilities`), pinned guidance tasks (`docs_begin`, `docs_guidance`), typed block/component/tree mutations, proposals/changesets, annotations, and gated completion checks (`docs_check`). |
| [`packages/docs-cli`](packages/docs-cli) | Companion CLI (`docs`): `render`, `grep`, `backlinks rescan`, `links check`, `audit`, `style`, `migrate`, `serve`, `export`, and `code-theme`. |
| [`packages/docs-publish`](packages/docs-publish) | Standalone Node/browser publishing package (`publishCollection`) that renders allowlisted collections to static HTML with bundled fonts, static SVG diagrams, fullscreen viewers, client-side search, and an optional local draft editor entry point. |
| [`packages/framework`](packages/framework/SKILL.md) | Operational agent skill (`SKILL.md`, `10-cookbook/`, `30-workflows/`) pointing to the canonical standards and workflows in the host corpus. |

### External submodules (`external/`)

| Submodule | Role |
|---|---|
| [`external/canvas`](external/canvas) | Interactive node-and-edge diagram engine (`@codecaine-ai/canvas`) powering `canvas` blocks and full-screen diagram inspection. |
| [`external/sequence`](external/sequence) | Sequence diagram DSL, layout engine, and writing guide (`@codecaine-ai/sequence`) powering `sequence` blocks. |
| [`external/annotations`](external/annotations) | Shared annotation primitives and React UI (`@codecaine-ai/annotations`) powering block comments and review threads. |

### Package separation

`docs-viewer` is the embeddable UI product and `docs-workbench` is one host of it. Dependency direction is strictly `docs-workbench -> docs-viewer -> docs-model`, with `docs-model` kept React-free and no package importing host-app code. See [`VIEWER-HOST-SEPARATION.md`](VIEWER-HOST-SEPARATION.md); boundaries are enforced by [`import-boundaries.test.ts`](import-boundaries.test.ts).

---

## Hosting Model

### 1. Central Service (default)

When the `docs-mcp` background service is installed, it runs one authenticated loopback authority shared across MCP clients and local browser workbenches:

- Agents connect via MCP (`docs_capabilities` -> `docs_begin` -> `docs_guidance` -> typed edits -> `docs_check`), discovering workspace projects through `members.json`, package workspaces, or `codecaine.docs.json`.
- Running `bun run docs serve --root <path>` automatically detects the running central service, registers the corpus, and opens/proxies through the shared authority so human edits and agent edits share locks, revision hashes, SSE updates, and undo.

```bash
# Preview and install the MCP integration for supported clients
bun packages/docs-mcp/src/cli.ts install
bun packages/docs-mcp/src/cli.ts install --write
bun packages/docs-mcp/src/cli.ts doctor

# Open a registered project in the shared workbench
bun packages/docs-mcp/src/cli.ts ui --workspace .. --project docs-system --port 4808
```

### 2. Standalone Mode

Pass `--standalone` to run a completely self-contained local workbench (process-local store, API, and static or HMR SPA) with no central daemon required — ideal for isolated development, CI checks, or one-off repo browsing:

```bash
bun run docs serve --standalone --root ./docs --port 4800
```

Hosts with their own backend can also embed `docs-server` (`createDocsStore` / `createDocsRoutes`) and `docs-viewer` directly, or build read-only static sites via `docs export --root ./docs --out ./dist` and `@codecaine-ai/docs-publish`.

---

## Quickstart

### Work in this repository

```bash
# In a fresh git worktree, link workspace packages and mirrored dependencies first
make link

# Serve this repo's own docs corpus (or run Vite HMR in dev-web)
make serve      # cached static SPA on :4802
make dev-web    # Vite HMR on :4803
```

### Install outside Codecaine Core

In a standalone checkout, install from this repository's lockfile.

```bash
git submodule update --init
bun run mirror
for member in annotations canvas prompt-kit sequence; do
  (cd "external/$member" && bun run mirror)
done
bun install --frozen-lockfile
bun run docs serve --standalone --root ./docs --port 4800
```

The flat submodule setup avoids the nested Docs System copy in Canvas.

### Adopt in another repository

1. Add `docs-system` (or configure your workspace) and install dependencies inside the mount.
   - If your repo uses `packages/*` workspaces, mount under a path outside your workspace globs (such as `tools/docs-system`) to avoid workspace collisions.
   - Never run `git clone --recursive` blindly if your superproject also embeds `external/canvas`; clone flat and initialize only the submodules you need.
2. Add a script to your `package.json`:
   ```json
   "docs": "bun path/to/docs-system/packages/docs-cli/src/index.ts"
   ```
3. Migrate existing Markdown non-destructively (writes `doc.json` beside `.md`/`.mdx` without deleting originals):
   ```bash
   bun run docs migrate --dry-run
   bun run docs migrate
   ```
4. Serve or inspect the corpus:
   ```bash
   bun run docs serve --standalone --root ./docs --port 4800
   bun run docs audit ./docs
   bun run docs links check ./docs
   ```

---

## Development and Testing

These targets need the Codecaine Core workspace: install with `cd .. && bun install` from a Core checkout. A standalone checkout supports `bun install`, `docs serve` and the CLI only.

Run all commands from the `docs-system` root. Never run a bare `bun test` (it sweeps `external/` and non-suite trees); use the `Makefile` targets instead.

### Worktree setup

```bash
make link                 # link @codecaine-ai/docs-* packages, bins, and mirrored dependencies
```

### Verification tiers

```bash
# Tier 1 — fast check on every change
make typecheck            # tsc --noEmit across the workspace

# Tier 2 — changed-files gates before opening a PR
make test-changed         # Bun test areas reached by changes against origin/main
make test-keepers-changed # Playwright e2e keeper suites reached by changes (excluding @quarantine)

# Tier 3 — full suite
make check                # make typecheck + all 10 Bun test areas
bunx playwright test --grep-invert @quarantine
```

### Per-area test targets and dev helpers

```bash
# Run a single Bun test area (matches CI jobs)
make test-docs-model
make test-docs-style
make test-docs-index
make test-docs-cli
make test-docs-server
make test-docs-viewer
make test-docs-workbench
make test-docs-mcp        # runs from packages/docs-mcp with its own bunfig preload
make test-docs-publish
make test-repo            # import-boundaries, link-packages, and root eval suites

# Workbench dev helpers
make dev                  # Electron app with hot reload
make dev-web              # Browser workbench with Vite HMR on :4803
make spa                  # Rebuild the cached static SPA bundle
make help                 # List all Makefile targets
```

Use the [writing evaluations](evals/quality-climb/writing/README.md) to compare
two models or guide revisions on the same sources. The offline runner checks
page structure. Separate reader questions test whether the page supports the task.

---

## License

MIT (see [`LICENSE`](LICENSE)) for original code in this repository.

Two files are vendored, labeled, non-verbatim ports from [BlockSuite](https://github.com/toeverything/blocksuite) (MPL-2.0), each with its own `NOTICE` explaining provenance and MPL-2.0 file-level compliance:

- [`packages/docs-viewer/src/editor/menus/vendor/blocksuite/NOTICE`](packages/docs-viewer/src/editor/menus/vendor/blocksuite/NOTICE)
- `external/canvas/packages/canvas/src/vendor/blocksuite/NOTICE` (inside the `canvas` submodule)

Do not modify the vendored/ported files without updating their `NOTICE` and file-header provenance comments accordingly.

### Editor compatibility baseline

The shared editor browser test compares the visible counter text, the full
ProseMirror document tree, and adjacent paragraph editing with a recording from Docs System
`c201e729d614d5a83f4f1557981cc2750fad65f2`. It also checks live editor
teardown. The recording uses a fixed clock and UTC. To reproduce it, check out
that revision in an installed Core layout and run this command from the
current Docs System checkout.

```sh
bun packages/docs-viewer/src/editor/views/__browser__/record-counter-parity.ts \
  /path/to/archived/core/docs-system /path/to/counter-parity.json
```

The opt-in production and development 100-node timing cases were retired
because React is no longer a Docs System performance target. Both cases
and their fixtures are available at the recorded revision. The regular
100-node Effect UI runtime check still runs in the Viewer suite.

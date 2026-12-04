The Bun-side package deriving inbound-reference lookup from document bundles and canvas sidecars: SQLite storage, reference-path identity, docs-root confinement, and move-time fixup. Source: `packages/docs-index`.

## Governed By

Cross-doc linking: the corpus-level linking contract this package makes queryable and maintainable.

## Decisions

### The index is derived state, never save authority

- The database lives at `<docsRoot>/.index/backlinks.db`, gitignored and rebuildable from `doc.json` and `*.canvas.json`. It stores extracted reference facts only and never bypasses docs-server contracts.

- Canonical content stays in files so clones and branches never treat the database as document state. Separating indexing from saves ensures an index error never blocks a valid save.

- Applies to: `packages/docs-index/src`, `packages/docs-server/src/backlinks-cache.ts`. Future derived state follows the same rebuildable, non-vetoing pattern.

### Library Subpaths Only Without HTTP, Binary, or UI Runtime

- The package exports the root barrel plus `./backlinks`, `./ref-match`, `./move-doc`, `./paths`, `./project-policy`, `./subtree-guard`, `./safe-path`, and `./codebase-docs`. It exposes no HTTP routes, CLI binary, or browser UI runtime.

- Why: An HTTP-free library keeps link checks and maintenance scripts usable without constructing a server; the merge into docs-server was considered and rejected on the packages page. `bun:sqlite` already forces the package out of every browser bundle.

- Applies to: `packages/docs-index`. Future index capabilities land as library subpaths.

### Confinement is one package contract

- Docs-root confinement rejects absolute paths, traversal segments, empty segments, and null bytes. It lives in `packages/docs-index/src/paths.ts` and serves move and server callers.

- One shared confinement helper prevents per-caller path logic from drifting away from the root contract.

- Applies to: `packages/docs-index/src/paths.ts` and its consumers. Every future path-accepting entry point routes through these helpers.

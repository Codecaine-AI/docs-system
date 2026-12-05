This embeddable Bun package owns document storage, per-path locking, atomic writes, history, proposals, change sets, live SSE events, and Elysia HTTP routes. Source lives in packages/docs-server.

## Governed By

Three design pages define the persistence and measurement rules that this server enforces.

- Mutation Model defines optimistic concurrency, draft locks, change sets, and undo guarantees.

- Serialization defines atomic canonical writes and sidecar persistence.

- Text Measurement specifies HarfBuzz loading before save-time layout lints.

## Decisions

### Single Write Authority Per Docs Root

`createDocsStore(docsRoot)` in store.ts is the sole write authority for one canonical docs root. UI routes, MCP tools, and CLI commands all converge on the same store primitives.

| Module | Responsibility |
| --- | --- |
| `store.ts` | Per-root store, exclude policy, journal recovery, and read/write locking. |
| `doc-ops.ts` | Per-path mutex, hash check, save-time lint, history, and atomic writes. |
| `routes.ts` | Mountable Elysia route factory for tree, bundles, assets, themes, and SSE. |
| `agent-tools.ts` | Typed agent facades for docs, canvases, sequences, proposals, and undo. |
| `tree-index.ts` | Immutable watched tree snapshots, debounced rebuilds, and ETag hashes. |

### Path Locking and Unlocked Reads

All writes serialize per path in doc-ops.ts and save by writing a temp file and renaming it into place. Reads never queue behind slow writes.

- `UNLOCKED_READS` in store.ts runs read methods outside the store-operation lock while every write method keeps it.

- store-lock.test.ts checks that reads do not block behind locked writes and exercises write-lock enforcement on store writes.

- Startup recovers any unfinished change-set journal before the first write runs, and proposal-ops.ts keeps staged proposals atomic.

### Immutable Tree Index and Host Agnosticism

`treeIndex` in tree-index.ts serves deep-frozen tree snapshots from memory for watched roots. routes.ts and agent-tools.ts stay free of UI frameworks and host-app concepts.

- Watched roots debounce watcher events by 200 ms, swap snapshots atomically, and retry failed walks from 1 s up to 10 s.

- Local create, move, and delete writes call `invalidate(root)` immediately so the next tree read reflects the change.

- `GET /api/tree` pairs docs-tree.ts with ETag headers from tree-etag.ts, and path checks use safe-path.ts.

### Lazy Exact Text Measurement

`textMeasureReady()` in text-measure.ts starts loading HarfBuzz at route creation and runs up to 3 total loads before stopping. If HarfBuzz cannot load, lints stay active on the approximate table backend.

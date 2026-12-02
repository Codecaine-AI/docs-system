Each page bundle persists canonical JSON on disk so git diffs stay small and writes verify exact hash preconditions. In `docs/10-guides/20-retries`, canonical bytes produce one `docHash` for `retries-guide`, while raw-byte hashes guard history blobs, sidecars, and tree plans.

**Serialization Contract Card**

| Contract | Source | Stored Path | Hash Scope | Write Path |
| --- | --- | --- | --- | --- |
| Canonical doc tree | model `doc-schema.ts` | bundle `doc.json` | Canonical `docHash` | server `doc-ops.ts` |
| Page history | server `doc-history.ts` | root `.doc-history/` | Raw `sha256Hex` | server `doc-history.ts` |
| Bundle sidecars | server `bundle.ts` | bundle `*.json` | Raw UTF-8 text | safe-path `atomicWrite` |
| Tree revision & plan | server `tree-etag.ts` | Corpus tree & read set | `treeEtag`, `tree_hash` | server `manage-files.ts` |
| Markdown projection | model `project-markdown` | Computed at read time | None (derived) | Read-only |

## Persisted Corpus Layout

Blue marks the `retries-guide` page bundle, green marks durable page history, and orange marks corpus-level change sets and locks.

```
.changesets/  # Corpus-level change sets and journals
├── tree-journal/  # Durable delete staging (<id>/deleted and manifest.json)
├── .management-lock  # Corpus lock serializing manageFiles and restoreManagedFiles
├── <id>.journal.json  # Crash-recovery apply journal for an in-flight accept
└── <id>.json  # Persisted DocChangeSet record
.doc-history/  # Durable raw-byte page history root
├── blobs/  # Content-addressed doc.json copies (<hash[0..2]>/<hash>)
└── pages/10-guides/20-retries/
    └── versions.jsonl  # Append-only DocVersion log, oldest first
10-guides/20-retries/  # Page bundle for retries-guide (root b-root)
├── assets/
│   ├── canvases/
│   │   └── flow.canvas.json  # Embedded Canvas sidecar (./assets/canvases/...)
│   └── sequences/
│       └── retry.sequence.json  # Embedded Sequence sidecar (./assets/sequences/...)
├── annotations.json  # Optional review annotations sidecar
├── doc.json  # Canonical block tree with b-h1, b-limit, and b-tbl
└── proposals.json  # Staged and resolved DocProposal records
```

## Four Live Hash Scopes

Four SHA-256 hash scopes separate logical document identity from raw disk bytes in `packages/docs-server/src/content-hash.ts`, `packages/docs-server/src/doc-history.ts`, and `packages/docs-server/src/tree-etag.ts`.

**Live Hash Scopes and Preconditions**

| Hash Scope | Input Bytes | Read Field | Write Precondition |
| --- | --- | --- | --- |
| Canonical `docHash` | `serializeDocDocument` output after legacy coercion | `doc_hash` | `expected_hash`, `DocProposal.baseHash` |
| Raw `doc.json` bytes | `sha256Hex` on exact disk bytes | `DocVersion.hash`, `liveHash` | `ChangeSetJournalEntry.beforeHash`, `createdDocSha256` |
| Raw UTF-8 sidecar text | `createContentHash` on raw sidecar text | `annotations_hash` (or `null`), `content_hash` | `expected_hash`, `expected_component_hash` |
| Tree revision hash | `treeEtag(tree)` or `manageFiles` plan entries | `ETag`, preview `tree_hash` | `If-None-Match`, `expected_tree_hash` |

## Canonicalization Rules

The serializer in `packages/docs-model/src/doc-schema.ts` defines exact byte boundaries between canonical document identity and raw disk files.

- **Fixed Key Order and DFS Blocks**

  - `serializeDocDocument` writes 2-space JSON with a trailing newline, fixed top-level and block key order, and depth-first block order from `docBlockOrder`.

  - Top-level keys of `block.props` sort alphabetically, but arbitrary nested prop objects keep their original key order without recursive sorting.

- **Coercion and Raw-Byte Divergence**

  - `validateDocDocument` coerces retired `quote` blocks to `paragraph` and unknown string types to `callout` before `docHash` is computed.

  - On a hand-edited non-canonical file, `docHash` differs from raw `liveHash` until the next save writes canonical bytes.

- **Sidecar and Tree Preconditions**

  - Sidecar loaders in `packages/docs-server/src/bundle.ts` hash raw UTF-8 text and return `null` for `annotations_hash` when `annotations.json` is absent.

  - Tree moves, deletes, and renames in `packages/docs-server/src/manage-files.ts` check `expected_tree_hash` against the reviewed preview plan before taking locks.

> **INFO: Derived Projections & Bundle Paths** — `projectToMarkdown` computes Markdown at read time and never persists a mirror file. `canonicalBundleSrc` normalizes bare `assets/...` paths to `./assets/...` so bundle links resolve consistently.

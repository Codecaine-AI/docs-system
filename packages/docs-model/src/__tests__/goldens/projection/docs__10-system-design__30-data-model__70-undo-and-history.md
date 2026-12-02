Docs System separates fast single-use undo in memory from durable append-only page history on disk so every save remains recoverable. Accepting the `b-limit` edit in `docs/10-guides/20-retries` writes a raw-byte version to `.doc-history/` and records an ephemeral `patch-ledger` inverse for immediate undo.

**Undo and History Contract Card**

| Contract | Source | Stored Path | Hash Scope | Write Path |
| --- | --- | --- | --- | --- |
| Ephemeral undo ledger | server `patch-ledger.ts` | In-memory per root | `hashAfterApply` | record `patch-ledger.ts` |
| Durable page history | server `doc-history.ts` | root `.doc-history/` | Raw `sha256Hex` | append `doc-history.ts` |
| History restore | server `doc-history-ops` | bundle `doc.json` | Raw + docHash | restore `doc-history-ops` |
| Patch undo replay | server `agent-tools.ts` | Doc, sidecar, tree | `hashAfterApply` | replay `undo_patch` |

## Ephemeral Undo and Durable Page History

The two recovery stores differ in scope, persistence, and sidecar impact across every write.

**Comparison of Undo Ledger and Page History**

| Dimension | Ephemeral Undo (patch-ledger) | Durable Page History (.doc-history/) |
| --- | --- | --- |
| Identifier | `patchId` (UUID minted per write) | Raw-byte `hash` (64-char SHA-256 hex) |
| Scope | `doc`, `canvas`, `sequence`, `tree`, `sidecars`, `compound` | Single page `doc.json` bytes only |
| Lifetime | In-memory per process, single-use, capped at 200 per root | Append-only fsynced disk blobs and `versions.jsonl` |
| Effect | Consumes patch and replays exact inverse after checking `hashAfterApply` | Appends new `writer: "restore"` version without touching sidecars |

## In-Memory Patch Ledger

The process-local ledger in `packages/docs-server/src/patch-ledger.ts` stores six root-scoped patch kinds and caps each canonical root at 200 entries.

**StoredPatch** — packages/docs-server/src/patch-ledger.ts#StoredPatch

```
docsRoot: string  # Canonical corpus root from `canonicalDocsRoot`. `getStoredPatch` refuses cross-root lookups.
kind: "doc" | "canvas" | "sequence" | "tree" | "sidecars" | "compound"  # Discriminant: `"doc"`, `"canvas"`, `"sequence"`, `"tree"`, `"sidecars"`, or `"compound"`.
createdAt: string  # ISO-8601 UTC timestamp recorded when the patch entered the ledger.
path?: string  # Docs-root-relative target path present on `"doc"`, `"canvas"`, and `"sequence"` patches.
filePath?: string  # Exact docs-root-relative file path stored on `"doc"` patches to target flat or bundle `doc.json`.
inverse?: DocOp[] | TreeOpInverse  # Exact reverse-order `DocOp[]` on `"doc"` patches or `TreeOpInverse` descriptor on `"tree"` patches.
priorSnapshot?: InteractiveCanvasDocument | SequenceDocument  # Whole pre-write `InteractiveCanvasDocument` or `SequenceDocument` stored on `"canvas"` and `"sequence"` patches.
hashAfterApply?: string  # Post-write content hash verified before replaying `"doc"`, `"canvas"`, or `"sequence"` undo (409 on drift).
files?: Array<{ path: string; beforeContent: string | null; hashAfterApply: string | null }>  # Array of `{ path, beforeContent, hashAfterApply }` snapshots stored on `"sidecars"` patches.
patchIds?: string[]  # Ordered member patch ids on `"compound"` patches, undone in reverse and evicted atomically as one unit.
```

```json
{
  "docsRoot": "/corpus/docs",
  "kind": "doc",
  "path": "10-guides/20-retries",
  "filePath": "10-guides/20-retries/doc.json",
  "inverse": [
    {
      "type": "updateBlock",
      "blockId": "b-limit",
      "text": [
        {
          "insert": "Wait 30 seconds before retrying. "
        },
        {
          "insert": "backoff",
          "attributes": {
            "reference": {
              "kind": "source",
              "path": "packages/client/retry.ts",
              "symbol": "backoff"
            }
          }
        }
      ]
    }
  ],
  "hashAfterApply": "7b3d91a04c2e",
  "createdAt": "2026-12-01T10:07:05.000Z"
}
```

## Durable Page History

Every page write appends a `DocVersion` line to `.doc-history/pages/<path>/versions.jsonl` and stores raw bytes under `.doc-history/blobs/<hash[0..2]>/<hash>` via `packages/docs-server/src/doc-history.ts`.

**DocVersion** — packages/docs-server/src/doc-history.ts#DocVersion

```
path: string  # Page bundle path relative to the docs root, or `""` for a root `doc.json`.
hash: string  # 64-character SHA-256 hex digest of the raw `doc.json` bytes saved under `.doc-history/blobs/`.
at: string  # ISO-8601 UTC timestamp when `recordDocVersion` persisted the entry.
writer: string  # Origin label such as `task <id>`, `session <id>`, `docs-server`, `seed`, `recovered`, `restore`, or `changeset <id>`.
ops: unknown[] | null  # Applied `DocOp` array (including any title cleanup ops), or `null` for whole-file writes, moves, recoveries, and restores.
prevHash: string | null  # Raw hash of the version this write replaced, or `null` for the first recorded version of the page.
```

```json
{
  "path": "10-guides/20-retries",
  "hash": "7b3d91a04c2e8f1a",
  "at": "2026-12-01T10:07:05.000Z",
  "writer": "changeset cs-retries-45s",
  "ops": [
    {
      "type": "updateBlock",
      "blockId": "b-limit",
      "text": [
        {
          "insert": "Wait 45 seconds before retrying."
        }
      ]
    }
  ],
  "prevHash": "4e07408562be9d01"
}
```

## History-First Save, Drift Recovery, and Restore

Writing history before replacing `doc.json` guarantees no committed save from Mutation Model or `packages/docs-server/src/doc-history-ops.ts` loses a prior version.

```process-outline
Durable History and Restore
     -> History-First Save
          -> Acquire withPathLock on versions.jsonl and compare previous disk bytes to the last recorded hash
          -> If previous disk bytes diverge from the last version hash
               -> Write the live bytes as a blob and queue a writer "recovered" version so prevHash stays continuous
          -> Write the new raw blob via temp file, fsync, and rename into .doc-history/blobs/<hash[0..2]>/<hash>
          -> Append and fsync the DocVersion line(s) to versions.jsonl, adding a leading newline after any torn crash line
          -> Replace doc.json via atomicWrite only after history fsync succeeds
               > DocHistoryWriteError returns 500 before doc.json changes.
     -> Drift and Move Tracking
          -> Before renaming a page or folder, call recordMovedPages to record each doc.json blob at its destination path
          -> When parseVersions reads versions.jsonl, ignore any torn trailing line left by an interrupted append
     -> Non-Destructive Restore
          -> Call docs_history_restore (or POST /api/history/restore) with expected_hash for live canonical docHash and hash for the target raw DocVersion.hash
          -> Lock doc.json, check expected_hash (409 stale, 428 missing) and DraftLock (423), then validate the target raw blob from versions.jsonl (422 if invalid)
          -> Append a new DocVersion with writer "restore" and ops null, then atomically write restored bytes to doc.json
               > Every earlier version stays in versions.jsonl, and sidecars such as annotations.json stay unchanged.
```

## Exact Inverse Example

Updating `b-limit` in `docs/10-guides/20-retries` produces this exact forward and inverse pair, which `undo_patch` replays in `packages/docs-server/src/agent-tools.ts` with `validateProps: false` and `normalize: false`.

```json
{
  "forward": {
    "type": "updateBlock",
    "blockId": "b-limit",
    "text": [
      { "insert": "Wait 45 seconds before retrying. " },
      { "insert": "backoff", "attributes": { "reference": { "kind": "source", "path": "packages/client/retry.ts", "symbol": "backoff" } } }
    ]
  },
  "inverse": [
    {
      "type": "updateBlock",
      "blockId": "b-limit",
      "text": [
        { "insert": "Wait 30 seconds before retrying. " },
        { "insert": "backoff", "attributes": { "reference": { "kind": "source", "path": "packages/client/retry.ts", "symbol": "backoff" } } }
      ]
    }
  ]
}
```
> **L2-9 (Forward op):** Replaces b-limit text while preserving its blockId and backoff source reference.
> **L10-19 (Stored inverse):** Replayed by undo_patch only while live docHash still matches hashAfterApply.

Two retention rules bound ledger memory without breaking multi-page rollbacks or diagnostics.

- **Atomic Compound Eviction and Batch Suspension**

  - Each canonical docs root caps live patches at `MAX_PATCHES_PER_ROOT` (200) and evicts a `compound` patch together with all its live member patches.

  - `withPatchBatch` suspends eviction on a root during `acceptChangeSet` and preserves the new compound unit when trimming resumes.

- **Dropped Patch Tracking and Single-Use Replay**

  - The ledger remembers up to `MAX_DROPPED_REMEMBERED` (2000) evicted ids so `patchWasDropped` distinguishes dropped patches from unknown ids.

  - `undo_patch` consumes a stored patch on success and returns 409 if the target drifted since `hashAfterApply`, leaving recovery to `docs_history_restore`.

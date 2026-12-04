Every page edit runs through one server write pipeline that checks preconditions, validates ops, writes history first, and persists canonical JSON. Updating `b-limit` in `docs/10-guides/20-retries` executes this pipeline, while Undo and History, Proposals and Change Sets, Copy and Paste, and Translation Layer own their respective flows.

**Mutation Model Contract Card**

| Contract | Source | Stored Path | Hash Scope | Write Path |
| --- | --- | --- | --- | --- |
| DocOp algebra | model `doc-ops.ts` | In-memory transform | None (pure) | pure `applyOps` |
| Bundle save pipeline | server `doc-ops.ts` | bundle `doc.json` | Canonical `docHash` | locked `doc-ops.ts` |
| Forwarded sidecar op | server `store.ts` | bundle `assets/*/*.json` | Doc + sidecar hash | store `forward*Action` |
| Draft lock lease | server `draft-locks.ts` | In-memory per root | None (180 s TTL) | store `DraftLockStore` |
| Change broadcast | server `docs-events.ts` | In-memory SSE stream | None (ephemeral) | pub/sub `docs-events.ts` |

## Seven DocOp Primitives

The pure op reducer in `packages/docs-model/src/doc-ops.ts` transforms `retries-guide` without mutating its input and returns exact inverse ops in reverse apply order.

**DocOp Reducer Surface**

```
[action] applyOp(doc, { type: "insertBlock" }) -> DocOpResult  # Inserts a new block with a unique ASCII id into parent.children at index. Validates props with checkStateProps unless validateProps is false. Inverse deletes the inserted subtree.
  doc: DocDocument  # Current document before the insert.
  op: object  # Insert operation payload.
    type: "insertBlock"  # Literal op discriminant.
    blockId: string  # New stable ASCII id not present in doc.blocks.
    parentId: string  # Existing parent block id.
    index: number  # Insertion slot in [0, parent.children.length].
    blockType: DocBlockType  # One of the 24 canonical DOC_BLOCK_TYPES.
    props: Record<string, unknown>  # Typed props validated against the block schema.
    text?: DeltaSpan[]  # Optional rich-text spans.
  Example call:
    applyOp(doc, { type: "insertBlock", blockId: "b-note", parentId: "b-root", index: 2, blockType: "paragraph", props: {}, text: [{ insert: "Backoff uses jitter." }] })
[action] applyOp(doc, { type: "updateBlock" }) -> DocOpResult  # Shallow-merges props (keys set to undefined are deleted) and replaces text (null clears text) while keeping blockId stable for annotations and backlinks. Inverse restores prior prop keys and text.
  doc: DocDocument  # Current document before the update.
  op: object  # Update operation payload.
    type: "updateBlock"  # Literal op discriminant.
    blockId: string  # Existing block id preserved across the edit.
    props?: Record<string, unknown>  # Shallow-merge patch where undefined deletes a key.
    text?: DeltaSpan[] | null  # Replacement spans, or null to remove text.
  Example call:
    applyOp(doc, { type: "updateBlock", blockId: "b-limit", text: [{ insert: "Wait 45 seconds before retrying." }] })
[action] applyOp(doc, { type: "deleteBlock" }) -> DocOpResult  # Removes a non-root block in subtree mode (default, removes descendants) or reparent mode (splices children into the parent). Dangling annotations remain detectable. Inverse re-inserts removed blocks and restores child edges.
  doc: DocDocument  # Current document before the delete.
  op: object  # Delete operation payload.
    type: "deleteBlock"  # Literal op discriminant.
    blockId: string  # Existing non-root block id to remove.
    mode?: "subtree" | "reparent"  # "subtree" (default) or "reparent".
  Example call:
    applyOp(doc, { type: "deleteBlock", blockId: "b-note", mode: "subtree" })
[action] applyOp(doc, { type: "moveBlock" }) -> DocOpResult  # Detaches a non-root block and inserts it at toIndex inside toParentId, rejecting moves into itself or any descendant. Block id stays stable. Inverse moves the block back to its original parent and index.
  doc: DocDocument  # Current document before the move.
  op: object  # Move operation payload.
    type: "moveBlock"  # Literal op discriminant.
    blockId: string  # Existing non-root block id to relocate.
    toParentId: string  # Destination parent outside blockId subtree.
    toIndex: number  # Target slot after detachment.
  Example call:
    applyOp(doc, { type: "moveBlock", blockId: "b-tbl", toParentId: "b-root", toIndex: 1 })
[action] applyOp(doc, { type: "splitBlock" }) -> DocOpResult  # Splits a non-root block at a UTF-16 offset in [0, textLength], keeping children on the original id and minting a fresh non-colliding id for the tail sibling via idFactory. Inverse deletes the new sibling and restores original text.
  doc: DocDocument  # Current document before the split.
  op: object  # Split operation payload.
    type: "splitBlock"  # Literal op discriminant.
    blockId: string  # Existing non-root block id to split.
    offset: number  # UTF-16 code-unit cut offset in [0, textLength].
  idFactory: DocIdFactory  # Required factory that mints the fresh tail block id.
  Example call:
    applyOp(doc, { type: "splitBlock", blockId: "b-limit", offset: 15 }, idFactory)
[action] applyOp(doc, { type: "mergeBlocks" }) -> DocOpResult  # Joins two or more contiguous non-root siblings into a freshly minted id via idFactory, keeping the first block type and props and concatenating texts and children. Inverse re-inserts originals, moves children back, and deletes the merged block.
  doc: DocDocument  # Current document before the merge.
  op: object  # Merge operation payload.
    type: "mergeBlocks"  # Literal op discriminant.
    blockIds: string[]  # At least two distinct contiguous sibling ids in document order.
  idFactory: DocIdFactory  # Required factory that mints the merged block id.
  Example call:
    applyOp(doc, { type: "mergeBlocks", blockIds: ["b-limit", "b-note"] }, idFactory)
[action] applyOp(doc, { type: "componentAction" }) -> DocOpResult  # Runs a registered "<blockType>.<verb>" action on blockId. Local actions delegate through updateBlock (keeping blockId and producing an updateBlock inverse). Forwarded canvas or sequence actions fail in applyOp and run via DocsStore with both expected_hash and expected_component_hash.
  doc: DocDocument  # Current document before the action.
  op: object  # Component action payload.
    type: "componentAction"  # Literal op discriminant.
    blockId: string  # Existing block matching the action blockType.
    action: string  # Registry key formatted as "<blockType>.<verb>".
    params: Record<string, unknown>  # Action arguments validated by checkParams.
  Example call:
    applyOp(doc, { type: "componentAction", blockId: "b-tbl", action: "structured-table.updateCell", params: { row: 0, column: 1, value: "45 seconds" } })
```

## Server Write Pipeline

`applyDocOpsToBundle` in `packages/docs-server/src/doc-ops.ts` runs the entire read, guard, validate, history-first persist, and notify path inside one per-file lock.

```process-outline
Apply Doc Ops Pipeline
     -> Acquire Lock and Check Preconditions
          -> Resolve bundle path and acquire withPathLock on canonical doc.json path
          -> Load and validate bundle via loadDocBundle
          -> If expected_hash is missing and CODECAINE_DOCS_REQUIRE_HASH=1
               -> Return 428 with PAGE_HASH_REQUIRED and current_hash
          -> If expected_hash does not match canonical docHash
               -> Return 409 with current_hash and expected_hash
          -> If DraftLockStore reports a foreign active lease
               -> Return 423 with held_by lease info
     -> Apply Ops and Normalize
          -> Run applyOps with strict checkStateProps validation
               > Op or strict prop refusal returns 400 with issues and writes nothing.
          -> Revalidate the full result with validateDocDocument
               > Schema failure returns 422 and leaves doc.json unchanged.
          -> If normalize is not false
               -> Run titleHeadingFixOps to remove a duplicate opening H1 and prepend its inverse
     -> Run Blocking Lint Gate
          -> Await textMeasureReady and run lintDocument against the pre-write baseline
          -> If lint.blocking is nonempty
               -> Return 422 with lint.blocking findings and leave disk unchanged
     -> Persist History and Document
          -> Serialize canonical bytes with serializeDocDocument
          -> Record raw bytes in .doc-history/ via recordDocVersion first
               > DocHistoryWriteError returns 500 before doc.json changes.
          -> Write doc.json via docsFs(docsRoot).atomicWrite
               > A lost docs root returns 503 via isDocsPathRefusal.
     -> Record Undo and Notify
          -> Mint patchId and call recordDocPatch with inverse ops and new hash
          -> Trigger async backlinks reindex with indexDocSourceBestEffort
          -> Broadcast DocsChangeEvent on the root SSE stream when called through DocsStore
```

## Draft Lock Leases

`DraftLockStore.forRoot(docsRoot)` isolates active editor leases per `canonicalDocsRoot` with a 180 s (`180_000` ms) TTL so foreign sessions receive 423 while an editor types.

**DraftLockKey** — packages/docs-server/src/draft-locks.ts#DraftLockKey

```
kind: "doc" | "canvas" | "sequence"  # Resource category: `"doc"`, `"canvas"`, or `"sequence"`.
path: string  # Normalized docs-root-relative path stripped of leading `docs/` and trailing `/doc.json` by `canonicalDraftLockPath`.
```

```json
{
  "kind": "doc",
  "path": "10-guides/20-retries"
}
```

**DraftLockInfo** — packages/docs-server/src/draft-locks.ts#DraftLockInfo

```
sessionId: string  # Session identifier owning the lease. Writes carrying this same `sessionId` pass `checkForMutation`.
acquiredAt: string  # ISO-8601 UTC timestamp when `acquire` or `heartbeat` created or renewed the lease.
expiresAt: string  # ISO-8601 UTC expiry timestamp computed as `acquiredAt + 180_000` ms. Expired entries prune on lookup.
```

```json
{
  "sessionId": "sess-editor-1",
  "acquiredAt": "2026-12-01T10:00:00.000Z",
  "expiresAt": "2026-12-01T10:03:00.000Z"
}
```

## Write Refusals and Lock Ordering

Every refusal returns a typed HTTP status code and leaves `doc.json` untouched before disk persistence.

**Write Refusal Status Codes**

| Status | Trigger | Response Fields | Disk Effect |
| --- | --- | --- | --- |
| `400` | Invalid bundle path, malformed op, or strict prop failure | `detail`, `issues` | No write |
| `409` | Stale expected_hash or sidecar hash mismatch | `current_hash`, `expected_hash` | No write |
| `422` | Post-op schema failure or blocking lint findings | `issues`, `lint` | No write |
| `423` | Foreign active DraftLock lease held by another session | `held_by` | No write |
| `428` | Missing expected_hash when CODECAINE_DOCS_REQUIRE_HASH=1 | `detail`, `current_hash` | No write |
| `500` | recordDocVersion failed to write .doc-history/ | `detail` | No doc write |
| `503` | Lost or unavailable docs root on atomicWrite | `detail` | No doc write |

Three coordination rules keep concurrent edits, forwarded sidecar actions, and multi-file rewrites deadlock-free.

- **Mutex and Multi-File Lock Order**

  - `withPathLock` in `packages/docs-server/src/path-mutex.ts` serializes read-check-write sections per canonical file path inside one server process.

  - `manageFiles` in `packages/docs-server/src/manage-files.ts` acquires `.changesets/.management-lock` first, then locks files in order: `proposals.json`, `doc.json`, sidecars, and `annotations.json`.

- **Forwarded Component Actions**

  - `forwardCanvasAction` and `forwardSequenceAction` in `packages/docs-server/src/store.ts` check `expected_hash` on `doc.json` before checking `expected_component_hash`.

  - Forwarded writes mutate only the referenced sidecar file and store its full prior snapshot in the patch ledger.

- **SSE Change Broadcast**

  - `publishDocsChangeEvent` in `packages/docs-server/src/docs-events.ts` emits `DocsChangeEvent` payloads over an in-process SSE stream scoped by canonical docs root.

  - Each event reports `path`, `changedIds`, `patchId`, `actor`, and optional `annotation` metadata.

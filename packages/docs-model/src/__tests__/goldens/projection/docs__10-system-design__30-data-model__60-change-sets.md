Proposals stage validated block edits beside each page, and change sets group proposals, tree ops, and annotation migrations for atomic review. Updating `b-limit` in `docs/10-guides/20-retries` stages a `DocProposal` against canonical `docHash`, bundles it in a `DocChangeSet`, and accepts it with crash recovery.

**Proposals and Change Sets Contract Card**

| Contract | Source | Stored Path | Hash Scope | Write Path |
| --- | --- | --- | --- | --- |
| Page proposal | server `proposal-ops.ts` | bundle `proposals.json` | Canonical `docHash` | stage / accept `proposal-ops.ts` |
| Change set record | changesets `sidecar` | root `.changesets/` | Entry `baseHash` | server `changeset-ops` |
| Apply journal | changesets `journal` | journal `.journal.json` | Raw `beforeHash` | server `acceptChangeSet` |
| Delete staging | changesets `tree-ops.ts` | folder `tree-journal/` | File SHA-256 | server `deleteDocBundle` |
| Branch & PR binding | changesets `ops` | record `prUrl` | GitHub PR URL | server `changesetBind` |

## Staged Proposals

Each bundle stores staged and resolved proposals in `proposals.json` through `packages/docs-server/src/proposal-ops.ts` without modifying live `doc.json` bytes.

**DocProposal** — packages/docs-server/src/proposal-ops.ts#DocProposal

```
id: string  # UUID minted at staging time by `stageBundleProposal` or `stageBundleProposalAgainstDocument`.
ops: DocOp[]  # Validated `DocOp` array dry-run against the base document before writing `proposals.json`.
changedBlockIds: string[]  # Statically named block ids touched by `ops` for UI diff highlights and annotation receipts.
summary: string  # Short human-readable review description supplied when staging the proposal.
baseHash: string  # Canonical `docHash` of the live page (or virtual split destination) at staging time. Used to derive `stale`.
annotationId?: string  # Optional originating annotation id in `annotations.json` that this proposal answers.
alias?: string  # Optional display label for the staging actor or workflow.
sessionId?: string  # Optional actor session id checked against `DraftLockStore` during staging and acceptance.
status: "staged" | "accepted" | "rejected"  # Lifecycle state: `"staged"`, `"accepted"`, or `"rejected"`. Only `"staged"` proposals can be accepted or stale.
createdAt: string  # ISO-8601 UTC timestamp when the proposal was appended to `proposals.json`.
resolvedAt?: string  # ISO-8601 UTC timestamp set when accepted or rejected and cleared if undone or reopened.
lint?: LintReport  # Draft-phase `LintReport` captured from the dry-run document at staging time.
```

```json
{
  "id": "prop-retry-45s",
  "ops": [
    {
      "type": "updateBlock",
      "blockId": "b-limit",
      "text": [
        {
          "insert": "Wait 45 seconds before retrying. "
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
  "changedBlockIds": [
    "b-limit"
  ],
  "summary": "Raise retry wait to 45 seconds",
  "baseHash": "9f86d081884c",
  "annotationId": "a-retry-limit-1",
  "sessionId": "sess-agent-1",
  "status": "staged",
  "createdAt": "2026-12-01T10:05:00.000Z"
}
```

## Change Set Records

Corpus-level records live at `.changesets/<id>.json` and coordinate page entries, positioned tree ops, annotation migrations, and pull request metadata via `packages/docs-server/src/changesets/changesets-sidecar.ts`.

**DocChangeSet** — packages/docs-server/src/changesets/changesets-sidecar.ts#DocChangeSet

```
id: string  # Safe single-segment ASCII filename id matching `^[A-Za-z0-9-]+$`.
summary: string  # Human review summary displayed in the change-set header and annotation receipts.
status: DocChangeSetStatus  # Lifecycle status: `"open"`, `"applied"`, or `"declined"`. Stays `"open"` when a `conflict` is recorded.
sessionId?: string  # Optional Session id that staged the change set.
branch?: string  # Optional code branch name staged on a Session branch.
prUrl?: string  # Optional GitHub PR URL bound via `docs_changeset_bind` matching `https://github.com/<owner>/<repo>/pull/<n>`.
conflict?: DocChangeSetConflict  # Recorded refusal when an accept hits a stale base or incomplete recovery while `status` stays `"open"`. Cleared on a clean apply or decline.
  at: string  # ISO-8601 UTC timestamp when the conflict was recorded.
  detail: string  # Human-readable summary naming the conflicting pages or recovery steps.
  pages: Array<{ docPath: string; baseHash: string; liveHash: string | null }>  # Array of `{ docPath, baseHash, liveHash }` entries naming each mismatched page.
resolvedBy?: DocChangeSetResolvedBy  # Closure actor: `"person"`, `"pr-merged"`, `"pr-closed"`, or `"session-done"`. Cleared by `undoChangeSet`.
annotationId?: string  # Optional annotation id whose receipt receives `compoundPatchId` on accept.
annotationDocPath?: string  # Optional bundle path holding `annotationId`.
alias?: string  # Optional actor alias label for UI attribution.
entries: DocChangeSetEntry[]  # Ordered `{ docPath, proposalId }` references applied at slot index `0..entries.length - 1`.
treeOps: PositionedDocChangeSetTreeOp[]  # `create-doc`, `delete-doc`, or `move-doc` ops with integer `position` in `[0, entries.length]` running before the entry at that slot.
annotationMigrations?: DocChangeSetAnnotationMigration[]  # Optional `{ fromDocPath, toDocPath, blockIds, remap? }` rules transferring annotations across moved or split blocks.
createdAt: string  # ISO-8601 UTC creation timestamp used to sort listed records.
resolvedAt?: string  # ISO-8601 UTC timestamp set on apply or decline and cleared on undo.
compoundPatchId?: string  # Live compound patch id in `patch-ledger` enabling atomic `undoChangeSet` in the same process.
```

```json
{
  "id": "cs-retries-45s",
  "summary": "Update retry wait to 45s",
  "status": "open",
  "sessionId": "sess-agent-1",
  "branch": "feat/retry-45s",
  "prUrl": "https://github.com/org/repo/pull/42",
  "entries": [
    {
      "docPath": "10-guides/20-retries",
      "proposalId": "prop-retry-45s"
    }
  ],
  "treeOps": [],
  "createdAt": "2026-12-01T10:06:00.000Z"
}
```

## Apply Journal and Delete Staging

Before the first page write, `acceptChangeSet` writes `.changesets/<id>.journal.json` via `packages/docs-server/src/changesets/changeset-journal.ts`, while `deleteDocBundle` in `packages/docs-server/src/changesets/tree-ops.ts` moves deleted folders to `.changesets/tree-journal/<id>/deleted`.

**ChangeSetJournal** — packages/docs-server/src/changesets/changeset-journal.ts#ChangeSetJournal

```
id: string  # Change-set id matching `<id>.journal.json` and `.changesets/<id>.json`.
startedAt: string  # ISO-8601 UTC timestamp when `acceptChangeSet` created the journal.
resolvedBy: DocChangeSetResolvedBy  # Closure actor passed to `acceptChangeSet` (`"person"` or `"pr-merged"`).
entries: ChangeSetJournalEntry[]  # One entry per proposal holding `docPath`, `proposalId`, canonical `baseHash`, raw-byte `beforeHash` (`null` if absent), `done`, and optional `preAccepted`.
treeOpsDone: number[]  # Indexes into `record.treeOps` that completed and recorded their inverse patch.
treeOpsStarted?: number[]  # Indexes into `record.treeOps` persisted before each tree op executes so crashes mid-op are visible.
moveBackStarted?: number[]  # Indexes of `move-doc` ops written before startup recovery renames a moved page back.
moveBackDone?: number[]  # Indexes of `move-doc` ops whose recovery rename and inbound link rewrites both completed.
owner?: object  # Process identity checked with `ps -o lstart=` so another process skips a journal only while the exact owner still runs.
  pid: number  # OS process id writing the journal.
  startedAt: string  # ISO-8601 UTC timestamp when this accept started.
  processStart?: string  # Cached `ps -o lstart=` stamp guarding against PID reuse across restarts.
rollingBack?: boolean  # Written `true` before in-process rollback begins so recovery never promotes an aborted apply to `"applied"`.
migrationsStarted?: boolean  # Written `true` before `applyAnnotationMigrations` runs so mid-migration crashes record a conflict.
migrationsDone?: boolean  # Written `true` after `applyAnnotationMigrations` completes. Treated as `false` when absent.
```

```json
{
  "id": "cs-retries-45s",
  "startedAt": "2026-12-01T10:07:00.000Z",
  "resolvedBy": "person",
  "entries": [
    {
      "docPath": "10-guides/20-retries",
      "proposalId": "prop-retry-45s",
      "baseHash": "9f86d081884c",
      "beforeHash": "4e07408562be",
      "done": false
    }
  ],
  "treeOpsDone": [],
  "treeOpsStarted": [],
  "owner": {
    "pid": 4210,
    "startedAt": "2026-12-01T10:07:00.000Z",
    "processStart": "Tue Dec 1 10:00:00 2026"
  },
  "migrationsDone": false
}
```

## Crash-Safe Accept, Rollback, and Recovery

`acceptChangeSet` in `packages/docs-server/src/changesets/changeset-ops.ts` pairs the apply journal with raw blobs from Undo and History so failed or crashed applies never leave silent partial writes.

```process-outline
Change Set Accept and Recovery
     -> Preflight and Write Journal
          -> Run ensureChangeSetRecovery, lock the change-set record, acquire ordered sentinel locks, and enter withPatchBatch
          -> Preflight non-tree-op entries against live canonical docHash and staged status
          -> If any entry is stale or a recovery journal is still kept
               -> Persist conflict on the open record and return 409 before any disk write
          -> Prepare annotation migrations and write .changesets/<id>.journal.json with raw beforeHash and owner stamp
     -> Apply Entries and Tree Ops
          -> For each slot position from 0 to entries.length
               -> Execute treeOps at position, writing treeOpsStarted before and treeOpsDone after each op
               -> Accept the entry at position, mark done in the journal, and collect its patchId
          -> Run applyAnnotationMigrations with migrationsStarted and migrationsDone marks and attach any annotation receipt
          -> Record compoundPatchId, write status applied to .changesets/<id>.json, and delete the journal
     -> Rollback on Failure
          -> Mark rollingBack true in the journal before the first undo
          -> Undo applied steps in reverse via undo_patch and roll back touched sidecars
          -> Restore each written page to its exact beforeHash bytes from .doc-history/ via restorePage
               > Clean rollback deletes the journal. Partial rollback keeps the journal for startup recovery.
     -> Startup Crash Recovery
          -> Skip any journal whose owner pid and ps start stamp still match a live process
          -> If all steps are done, rollingBack is false, and appliedProven confirms live bytes and accepted proposals
               -> Mark the record applied and delete the journal
          -> If steps are incomplete or rollingBack is true
               -> Move back completed move-doc ops, restore change-set-owned pages from .doc-history/, and reopen proposals
               -> If any page drifted, a create or delete began, or migrations stopped mid-run
                    -> Keep the journal, write conflict on the open record, and return 409 on accept until resolved or rejected
               -> If every step restored cleanly
                    -> Keep status open and delete the journal so a later accept can run cleanly
```

## Branch and PR Binding Lifecycle

A change set staged on a Session branch binds to its GitHub pull request and resolves automatically on merge or close.

**Branch and PR Lifecycle Transitions**

| Stage | Trigger or Tool | Record Status | Result |
| --- | --- | --- | --- |
| Stage on branch | `docs_changeset_stage` with `session_id` and `branch` | `"open"` | Stores branch and sessionId beside staged proposals |
| Bind pull request | `docs_changeset_bind` with GitHub PR URL | `"open"` | Validates https GitHub pull URL and persists prUrl |
| Merge (clean base) | `acceptChangeSet` with `pr-merged` | `"applied"` | Applies entries, sets resolvedBy and compoundPatchId, clears conflict |
| Merge (stale base) | `acceptChangeSet` detects hash drift | `"open"` | Persists conflict with baseHash and liveHash, writes no pages |
| Close or end session | `rejectChangeSet` (`pr-closed` / `session-done`) | `"declined"` | Rejects staged proposals, deletes kept journal, clears conflict |
| Undo applied set | `undoChangeSet` using `compoundPatchId` | `"open"` | Replays compound inverse, reopens batch proposals, clears resolvedAt |

Two staging rules keep splits and partial manual reviews compatible with whole-batch acceptance.

- **Virtual-Base Staging for Splits**

  - `stageBundleProposalAgainstDocument` stages a `split-doc` destination proposal against `createEmptyDocDocument` before the target bundle exists on disk.

  - After the leading `create-doc` tree op writes that minimal `doc.json`, its canonical `docHash` matches `baseHash` for normal acceptance.

- **Staleness and Per-Page Escape Hatch**

  - `getBundleProposals` computes `stale` on read whenever a `staged` proposal carries a `baseHash` different from live `docHash`.

  - Entries accepted individually before batch apply are flagged `preAccepted` in the journal so rollback and `undoChangeSet` never reopen them.

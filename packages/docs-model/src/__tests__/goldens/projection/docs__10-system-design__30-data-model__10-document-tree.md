A page stores its content as one `DocDocument` block graph inside `doc.json`, using a flat ID-keyed block map and ordered child arrays. This page owns the single-page block tree, while the multi-page folder hierarchy (`docs_tree` and `tree_health`) lives in Structure.

**Document tree contract card**

| Contract | Source | Stored Path | Hash Scope | Write Path |
| --- | --- | --- | --- | --- |
| `DocDocument` & `DocBlock` | `model doc-schema.ts` | Bundle `doc.json` | Canonical docHash (UTF-8) | `applyDocOpsToBundle` via `POST /api/ops` |
| `DeltaSpan` & `SpectreRef` | `model spectre-ref.ts` | Inline `text` in `doc.json` | Included in canonical docHash | `updateBlock`, `splitBlock`, `mergeBlocks` |

## Document and Block Shape

Every page parses into one `DocDocument` whose blocks draw from 23 closed block types in `DOC_BLOCK_TYPES` across 14 component families in `ALL_COMPONENTS`, shown below with `docs/10-guides/20-retries`.

**DocDocument** — packages/docs-model/src/doc-schema.ts#DocDocument

```
schemaVersion: 1  # Schema version enforced by `validateDocDocument`. Must equal `1`.
id: string  # Stable ASCII document ID matching `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,96}$`.
title?: string  # Display title rendered as page chrome. Omit to derive a title from the bundle folder name.
root: string  # Block ID of the single tree root. Must exist in `blocks` and never appear in any `children` array.
blocks: Record<string, DocBlock>  # Flat ID-keyed map of every block in the page. Every non-root block must be reachable from `root` once.
  <blockId>: DocBlock  # One block record whose `id` matches its enclosing map key.
    id: string  # Stable ASCII anchor matching the map key. Preserved by `updateBlock` and `moveBlock`.
    type: DocBlockType  # One of 23 types in `DOC_BLOCK_TYPES`. Retired `quote` coerces to `paragraph` on read.
    props: Record<string, unknown>  # Typed block properties validated against the block family's closed TypeBox schema.
    text?: DeltaSpan[]  # Inline rich-text spans carried only on block types where `carriesText` is `true`.
    children: string[]  # Ordered child block IDs defining tree nesting and depth-first document order.
```

```json
{
  "schemaVersion": 1,
  "id": "retries-guide",
  "title": "Retry Policy",
  "root": "b-root",
  "blocks": {
    "b-root": {
      "id": "b-root",
      "type": "paragraph",
      "props": {},
      "children": [
        "b-h1",
        "b-limit",
        "b-tbl"
      ]
    },
    "b-h1": {
      "id": "b-h1",
      "type": "heading",
      "props": {
        "level": 1
      },
      "text": [
        {
          "insert": "Retry Policy"
        }
      ],
      "children": []
    },
    "b-limit": {
      "id": "b-limit",
      "type": "paragraph",
      "props": {},
      "text": [
        {
          "insert": "Wait 30 seconds before retrying."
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
      ],
      "children": []
    },
    "b-tbl": {
      "id": "b-tbl",
      "type": "structured-table",
      "props": {
        "columns": [
          "Attempt",
          "Delay"
        ],
        "rows": [
          [
            "1",
            "30 seconds"
          ]
        ]
      },
      "children": []
    }
  }
}
```

## Inline Spans and References

Text-bearing blocks store inline formatting and typed mention chips as `DeltaSpan` entries whose `reference` mark uses `SpectreRef`. On a codebase corpus, `docs_check` extracts every `source` reference and verifies its target path in `code_links`.

**DeltaSpan & SpectreRef** — packages/docs-model/src/spectre-ref.ts#SpectreRef

```
insert: string  # Literal text content of the span. Inline markdown syntax is not parsed inside `insert`.
attributes?: DeltaSpanAttributes  # Optional formatting marks and typed link metadata validated by `validateDeltaSpans`.
  bold?: true  # Renders the span in bold when set to literal `true`.
  italic?: true  # Renders the span in italic when set to literal `true`.
  strike?: true  # Renders the span with strikethrough when set to literal `true`.
  code?: true  # Renders the span in inline code face when set to literal `true`.
  link?: string  # Non-empty outbound URL string.
  reference?: SpectreRef  # Typed doc or source reference chip shared with canvas link targets.
    kind: "doc" | "source"  # Allowed values: `"doc"` for a corpus bundle or `"source"` for a repo file.
    path: string  # Non-empty repo-relative path or bundle path checked by `validateSpectreRef`.
    symbol?: string  # Optional exported or local symbol name inside a source file.
    line?: number  # Optional finite line number inside a source file.
    section?: string  # Optional section or heading anchor inside a target doc.
    label?: string  # Optional display override shown on the rendered chip.
```

```json
{
  "insert": "backoff",
  "attributes": {
    "reference": {
      "kind": "source",
      "path": "packages/client/retry.ts",
      "symbol": "backoff",
      "line": 42,
      "label": "retry.ts#backoff"
    }
  }
}
```

## Graph Invariants and Legacy Coercion

`validateDocDocument` checks five graph invariants without throwing and coerces legacy block types on read before returning a typed result.

**Graph invariants and read-time coercion rules**

| Rule | Condition Checked | Validator Result |
| --- | --- | --- |
| Single root | `blocks[root]` exists and `root` never appears in any `children` array | Returns validation issue at $.root or the offending children entry |
| Single parent | Each non-root block ID appears in at most one children array | Rejects shared child references with both parent IDs reported |
| Acyclic walk | Depth-first walk from root never revisits an already visited block ID | Stops and returns a cycle issue at the revisited block |
| No orphan blocks | Every child ID resolves in blocks and every non-root block is reachable from root | Rejects missing child IDs and detached subtrees |
| ID stability | Every ID matches the ASCII pattern and equals its blocks map key | Rejects mismatches. In-place edits preserve IDs while split and merge mint new IDs |
| Retired quote type | `type` equals `"quote"` in `RETIRED_BLOCK_TYPE_REPLACEMENTS` | Coerces on read to paragraph, keeps text and children, and drops props |
| Unknown block type | Non-empty `type` string outside `DOC_BLOCK_TYPES` | Coerces on read to callout and stores the original type in props.kind if absent |
| Retired flavour key | Block contains the legacy `flavour` property | Rejected with an issue at $.blocks.<id>.flavour requiring type |

Two structural conventions govern how surfaces anchor into the tree and keep block nesting predictable.

- **Anchor Stability and Root Shell**

  - Annotations, patches, and backlinks anchor to block IDs, so `updateBlock` and `moveBlock` keep IDs while `splitBlock` and `mergeBlocks` mint fresh IDs.

  - The `root` block is a container shell, and both viewer rendering and markdown projection walk only its ordered `children`.

- **Nesting and Block Vocabulary**

  - Any block can parent another in the schema, while editor conventions nest only `list-item` and `callout` children and keep other blocks flat.

  - All 23 block types in `DOC_BLOCK_TYPES` partition across 14 component families in `ALL_COMPONENTS`, documented per type in Block Vocabulary.

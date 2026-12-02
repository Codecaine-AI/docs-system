The data model defines canonical document state, block identity, annotations, deterministic serialization, typed mutations, and multi-document change-sets. Every document bundle stores a normalized `doc.json` tree alongside optional `annotations.json` and component sidecars, independent of transport wiring.

## Canonical Document Shape

Every page parses into one `DocDocument` envelope whose flat `blocks` map and ordered `children` arrays form a single-parent acyclic tree.

**DocDocument** — packages/docs-model/src/doc-schema.ts#DocDocument

```
schemaVersion: 1  # Format version checked by `validateDocDocument`. Must equal `1`.
id: string  # Stable ASCII document identifier matching `^[A-Za-z0-9][A-Za-z0-9_.:-]{0,96}$`.
title?: string  # Display title rendered as page chrome. Omit to derive the title from the bundle folder name.
root: string  # Block ID of the single tree root. Must exist in `blocks` and never appear in any `children` array.
blocks: Record<string, DocBlock>  # Flat map of every block in the page keyed by block ID. Every non-root block must be reachable from `root` once.
  <blockId>: DocBlock  # One block entry whose `id` equals its map key.
    id: string  # Stable ASCII anchor matching the enclosing map key.
    type: DocBlockType  # Registered type string from `DOC_BLOCK_TYPES`. `quote` coerces to `paragraph`, and other unknown strings coerce to `callout`.
    props: Record<string, unknown>  # Typed properties validated by the block's closed component schema.
    text?: DeltaSpan[]  # Attributed inline text spans for block types where `carriesText` is true.
    children: string[]  # Ordered child block IDs forming a single-parent acyclic tree.
```

```json
{
  "schemaVersion": 1,
  "id": "demo-page",
  "title": "Demo Page",
  "root": "b-root",
  "blocks": {
    "b-root": {
      "id": "b-root",
      "type": "paragraph",
      "props": {},
      "children": [
        "b-intro"
      ]
    },
    "b-intro": {
      "id": "b-intro",
      "type": "paragraph",
      "props": {},
      "text": [
        {
          "insert": "Hello world."
        }
      ],
      "children": []
    }
  }
}
```

## Child Contracts

Six child contracts specify the document tree, component contract, sidecar annotations, hashing rules, single-document operations, and cross-document change-sets.

**Data model child contracts**

| Contract | Artifact | Owns |
| --- | --- | --- |
| Document and Block Tree | `doc.json` | Envelope, flat ID-keyed block map, ordered children, and graph invariants |
| Block Design | Component bundles | Per-type state schema, typed actions, human and agent renderers, themes, and adapters |
| Annotations | `annotations.json` | Human-to-agent request channel, block and span anchors, receipts, and dangling checks |
| Serialization and Hashing | Canonical UTF-8 bytes | Deterministic key ordering, markdown projection, and content hashes for write preconditions |
| Mutation Model | Seven-op algebra | Typed block ops, inverses, undo and redo, copy and paste, and atomic refusal |
| Multi-Document Change Sets | `docs/.changesets/` | Grouped cross-document proposals, tree ops, ordered accept with rollback, and compound undo |

Follow each group into its child contract pages.

- **Shapes and Storage**

  - Document and Block Tree, Block Design, Annotations, and Serialization define the on-disk shapes and deterministic bytes.

- **Mutations and Review Sets**

  - Mutation Model and Multi-Document Change Sets define single-page operations and grouped cross-page review transactions.

## Neighbors

The roster of 23 registered block types and their 14 component families lives in Block Vocabulary. Package structure and transport wiring live in Implementation.

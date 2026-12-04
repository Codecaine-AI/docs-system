The data model defines canonical page state, component contracts, sidecar annotations, deterministic bytes, typed mutations, change sets, and undo history. Every bundle such as `docs/10-guides/20-retries` stores a normalized `doc.json` block tree alongside optional `annotations.json` and diagram sidecars.

## Architecture Layers

Three layers separate corpus files on disk from pure schema validation and serialized write authority. `@codecaine-ai/docs-server` calls `@codecaine-ai/docs-model` to validate and serialize, then writes confined bundle files through `@codecaine-ai/docs-index/safe-path`.

```
Bundle & Corpus Storage [files] — docs/10-guides/20-retries/{doc.json,annotations.json} · docs/.changesets/
── `resolveDocBundleJsonPath` and `checkDocsPath` confine every file read and write inside the docs root and reject paths matching project `exclude` globs. ──
Pure Model (@codecaine-ai/docs-model) [stateless] — packages/docs-model/src/ · validateDocDocument, applyOps, serializeDocDocument
── `@codecaine-ai/docs-model` imports no filesystem or HTTP modules. `validateDocDocument` and `assertComponentRegistry` reject invalid trees and open block schemas before persistence. ──
Write Authority & Recovery (@codecaine-ai/docs-server) [stateful] — packages/docs-server/src/ · createDocsStore, applyDocOpsToBundle, withPathLock
```

## Child Contracts

Seven child pages define the stored formats, hash scopes, and write invariants for every data-model artifact.

**Data model child contracts**

| Page | Owned Artifact | Hash Scope | Core Invariant |
| --- | --- | --- | --- |
| Document Tree | `doc.json` | Canonical doc.json UTF-8 bytes | Flat ID-keyed block map forms a single-parent acyclic tree from root |
| Block Design | `ALL_COMPONENTS` | Page doc.json or target sidecar bytes | 24 block types partition across 15 families with closed TypeBox schemas |
| Annotations | `annotations.json` | Raw annotations.json bytes or null | Review requests live outside doc.json so annotation churn never alters doc hashes |
| Serialization | Canonical JSON and markdown | `createContentHash` SHA-256 hex | Identical trees serialize to identical UTF-8 bytes in depth-first block order |
| Mutation Model | Seven-op DocOp algebra | `expected_hash` on doc.json | Every valid op batch applies atomically and returns exact inverse ops |
| Proposals and Change Sets | `docs/.changesets/` | Per-page doc hashes and tree hash | Grouped proposals and tree ops accept with rollback or reject together |
| Undo and History | Patch ledger and page versions | Target file hash before undo | Applied patches replay stored inverses while every save records a version |

Follow the two groups below to inspect each child contract page.

- **Stored Shapes and Encoding**

  - Document Tree and Block Design define the single-page block graph, reference spans, and component registry.

  - Annotations and Serialization specify sidecar review requests, deterministic JSON ordering, and content hashes.

- **Mutations and Recovery**

  - Mutation Model and Proposals and Change Sets define single-page op batches and grouped multi-page review transactions.

  - Undo and History covers patch-ledger inverse replay and persisted page version snapshots.

## Stored Artifacts

Six stored records anchor document state, review proposals, change sets, and undo patches. Each entity card carries a `stateShapeRef` targeting its child state-shape contract:

<!-- canvas: ./assets/canvases/stored-artifacts.canvas.json -->

## Ownership Boundaries

Four adjacent system-design areas divide responsibilities so stored data contracts stay separate from transport and browser UX.

- **Data Model**

  - Owns stored shapes, graph invariants, SHA-256 hash scopes, and atomic server persistence.

- **Translation Layer**

  - Translation Layer owns dual-surface wire payloads and how human and agent views project one document state.

- **Block Vocabulary**

  - Block Vocabulary owns per-type `props` schemas and authoring examples across all 24 block types.

- **Editor Design**

  - Editor Design owns browser UX, clipboard rules in Copy and Paste, and theming in Style Rail.

The browser-only Effect UI and TipTap package turns validated documents into reading, editing, peeking, and annotation surfaces. Hosts supply data access, navigation, persistence callbacks, and embed implementations. Source: `packages/docs-viewer`.

## Governed By

Editor design: the interaction and presentation rules the package implements.

Block vocabulary: the block definitions each renderer realizes.

## Decisions

### Browser-Pure Dependencies and Explicit Host Seams

- The package depends on `docs-model`, `@codecaine-ai/annotations`, and `@effect/ui`, with no filesystem, SQLite, or external diagram engine imports. Host actions (reads, navigation, saves, locks, uploads, and diagram embeds) cross through the `DocsBackend` service and `DocBlockRendererHost` callbacks.

- Browser purity keeps the document format isolated and lets any Effect UI host mount the viewer. Direct transport or engine imports would weld the viewer to one host.

- Applies to: `packages/docs-viewer` (every future surface and capability). Host-app imports are enforced by `import-boundaries.test.ts`.

### The editor emits operations, never bytes

- Decision: The editor produces `DocOp[]` batches by identity diff (`pmToDoc`/`diffToOps` in `packages/docs-viewer/src/editor/core/convert.ts`) and hands them to the host through the single `onApplyOps` callback. It never constructs requests, writes documents, or learns URLs, expected-hash envelopes, disk, undo storage, or event delivery.

- Why: A direct write would cross the host boundary and bypass the mutation authority's hash, validation, undo, and event guarantees. Rejected: editor-owned persistence.

- Applies to: `packages/docs-viewer/src/editor`. Every future editing surface and flush trigger converges on the same conversion, diff, and `onApplyOps` boundary.

### Renderer components mirror model component ownership

- Decision: Each model component has a same-named folder under `packages/docs-viewer/src/components` owning its read descriptor and its `editor-nodes.ts` exports; the rich-text family subdivides one file per type inside its folder, and `linked-panels` is the explicit shared primitive layer. `packages/docs-viewer/src/__tests__/component-mirror.test.ts` enforces exact folder parity with docs-model's `ALL_COMPONENTS` in both directions, the descriptor registry closes over `DOC_BLOCK_TYPES`, and `editor-nodes-sync.test.ts` pins the node/block mappings. A new block component adds its viewer folder, descriptor, and node exports to pass.

- Why: Folder parity and registry closure prevent a model component or block type from silently becoming unreadable, and keep the central literals reviewable while the tests stop either side from drifting. Rejected: one central renderers file, which hides ownership and breaks the mirror.

- Applies to: `packages/docs-viewer/src/components`, `packages/docs-viewer/src/render/block-registry.ts`, the two parity tests: every future block component.

## Image Grid Rendering and Editing

- Decision: The rich-text image-grid descriptor and editor node view share ImageGrid. The editor changes typed props through updateAttributes and the existing operation diff.

- Why: One image renderer keeps asset resolution, ordering, and proportions consistent in readers, editor previews, static Docs exports, and published articles. CSS handles column wrapping without a client layout dependency.

- Covers image-grid.ts, image-grid-editor-node-view.ts, and image-grid.css.

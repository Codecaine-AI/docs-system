Object blocks edit directly inside the reading surface without modal dialogs. Custom Effect UI node views mounted through `EffectUiNodeView.make` add block-specific editing while the outer editor keeps structural authority. This page defines the three node-view patterns and lists which block types use each one.

## Structure

Three node-view patterns cover every block type in `packages/docs-viewer/src/editor/views/node-views.ts` and `callout.ts`.

| Pattern | Outer Editor | Inside the Block | Live Block Types |
| --- | --- | --- | --- |
| Editable text node view | Owns block position, selection, text content, and history | Renders live card chrome and local controls around editable contentDOM | code, callout |
| Editable atom node view | Treats the whole block as one structural leaf | Runs focused Effect UI editing controls and commits block props back | structured-table, process-outline, image-grid, html, app-embed |
| Read-only atom view | Treats the whole block as one structural leaf | Renders current state through the shared AtomBlockView without local editors | divider, image, video, canvas, sequence, file-tree, interaction-surface, state-shape, stack, call-stack, component-tree, pseudocode, file-explorer, chart |

## Editing Rules

Four rules govern in-place object editing across the workbench.

- **Edit where the block renders**

  - An editable object keeps its rendered form in the document and reveals its controls in place.

- **Editable text stays part of the document**

  - The code and callout node views keep text editable by the outer editor while rendering block chrome and local controls.

- **Editable atoms keep one document-level history**

  - Editable atoms like structured-table and process-outline write edits back through outer editor transactions so undo and redo stay document-level.

  - Each block's vocabulary page owns its cell or step behavior, focus furniture, and commit timing.

- **A missing custom view is an explicit read-only state**

  - Types without a custom node view render their current state as read-only atoms without local editing controls.

  - Their state changes through Typed actions until the type deliberately earns an editable node view.

> **Decision** — Each editable node view is a deliberate per-type decision rather than an automatic registry feature. Every other atom type renders through the shared read-only view.

## Design Rationale

Three goals shape the node-view split.

- **The document stays the workspace**

  - In-place controls preserve the object's position and its surrounding explanation while it changes.

- **Undo stays coherent**

  - Embedded editing islands commit into the outer document instead of creating a second, competing history.

- **Editing capability stays deliberate**

  - A custom node view is a type-owned interaction contract, not an automatic consequence of registry membership.

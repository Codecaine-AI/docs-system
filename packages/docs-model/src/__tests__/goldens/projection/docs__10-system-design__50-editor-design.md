Editor design defines the contract for the workbench's human surface: what any implementation presents and how it feels to use. It owns the reading frame and the system UI around and between blocks. Each block family's own appearance and editing behavior stays in Block vocabulary.

## Surface Contracts

Six sub-contracts divide the surface by user responsibility.

- Reading Surface

  - Layout lanes, page title, numbered sidebar, reference peek, backlinks footer, and PDF export.

- Editing Interactions

  - The always-editable feel across typing, insertion, selection, movement, and in-place editing.

- Style Rail

  - The two-pane styling surface, its content-type groups, override attribution, scoped resets, and registry-driven controls.

- Visual System

  - Design tokens, typography, fonts, themes, code colors, block widths, and text measurement.

- Canvas and Media

  - Inline and expanded viewing for canvas, sequence, image, image-grid, video, HTML, and app embeds.

- Copy and Paste

  - Block clipboard round-trips, structured markdown paste, and inline paste behavior.

## Capability Degradation

The surface degrades by capability, not by error. Every host-dependent feature (persistence, annotation writes, live events, theme writes, asset upload, and PDF export) arrives as an optional capability. When a host omits a capability, the workbench removes that control instead of failing. Static exports omit all write methods on `DocsClient`, so the same surface renders read-only without broken controls.

Every block type defines two forms of itself, rendering a visual component in the workbench and a deterministic, greppable markdown form on the agent surface. The vocabulary is the closed set of 24 types that both surfaces speak. Fifteen component families own those 24 types, and their reference pages sit in six groups.

> **Decision: Twenty-Four Registered Types** — The source of truth is `DOC_BLOCK_TYPES` in docs-model's `doc-schema.ts`, which lists 24 type strings. A small closed vocabulary keeps rendering predictable, the editor learnable, and the agent edit surface enumerable.

The vocabulary serves intent transfer across software systems, physical builds, plans, and research. Pick the most constrained built-in block that carries the shape, and reserve sandboxed `html` for bespoke visuals that no typed block can represent.

For structured contracts, `state-shape` pairs fields with an example instance, `interaction-surface` lists operations, and `code` holds annotated source evidence. For spatial, layered, or physical layouts, `canvas`, `stack`, `sequence`, `image-grid`, and `html` carry the geometry directly, and `chart` carries numbers and dates. See Structure for the shape-to-block routing table and Show the Shape escalation razor.

## The Twenty-Four Types

| type | family | purpose |
| --- | --- | --- |
| paragraph | rich-text | Rich text prose (delta spans). The default block. |
| heading | rich-text | Section heading. props.level picks h1-h6 (default 2). |
| list-item | rich-text | Bullet, ordered, or checklist item. props.checked marks a task. Nesting via child list-item blocks. |
| callout | rich-text | Highlighted note. props.tone colors it, props.variant picks the style (eyebrow by default, or hairline, rail, tab), and free-form props.kind names the type. |
| divider | rich-text | A horizontal rule separating sections. |
| image | rich-text | Image from the bundle's assets/images/. Props: src, alt, caption. |
| image-grid | rich-text | Ordered images with individual headings, alt text, captions, and responsive columns. |
| video | rich-text | Bundle video (src) or external URL (url). YouTube/Vimeo/Loom embed privacy-friendly players. |
| html | rich-text | Self-contained HTML/CSS artifact in an opaque-origin sandbox. Optional inline scripts. |
| app-embed | rich-text | Live view of a codebase-declared app in a sandboxed iframe. Carries app plus optional codebase, view, params, title, height, and poster. |
| code | code | Source code in text. props.language plus optional props.annotations side notes. |
| pseudocode | pseudocode | Algorithm sketch in text. Keywords and calls highlight, and optional props.diff reads leading +/- markers. |
| structured-table | structured-table | Typed table from props.columns (string[]) and props.rows (string[][]). |
| file-tree | file-tree | Rendered tree of props.entries: { path, note?, change?, from? }. |
| file-explorer | file-explorer | Editor-sidebar rows of props.entries with change badges, plus optional props.title and props.maxRows. |
| state-shape | state-shape | Recursive field tree ({ name, type?, required?, description?, fields? }) describing the shape of a structure's state. Optional source link. |
| interaction-surface | interaction-surface | Operation signatures ({ name, description?, params?, returns?, kind? }) describing how a system is changed or queried. |
| sequence | sequence | UML-style sequence diagram. props.src (or sequenceId) points at a SequenceDocument, optional props.title. |
| canvas | canvas | Embedded interactive canvas. props.canvasId (or legacy src) plus an optional view crop. |
| process-outline | process-outline | Ordered process outline. props.steps holds the recursive step tree with optional clarification-note leaves. |
| stack | stack | Boundary stack of nested named layers. props.nodes holds the layer tree with uses arrows, and optional props.boundaries name the rule enforced between layers. |
| call-stack | call-stack | One code path frame by frame. props.frames holds call and branch rows with comment, change, and path:line source. |
| component-tree | component-tree | Render tree. props.nodes holds component, hook, and branch rows with comment, change, and path:line source. |
| chart | chart | Chart drawn from props. props.chartType picks bar, line, scatter, heatmap, timeline, gantt, or quadrant and the shape of props.data. |

## The Six Groups

The family pages sit in six groups. Five group pages link to their family pages, and Charts holds the chart family page with one child page per chart type.

- Text and media

  - The Rich text family owns paragraph, heading, list-item, callout, divider, image, image-grid, video, html, and app-embed.

- Code

  - The code and pseudocode families each own the one type of the same name.

- Trees and paths

  - The file-tree, file-explorer, call-stack, and component-tree families each own the one type of the same name.

- Structured reference

  - The state-shape, interaction-surface, and structured-table families each own the one type of the same name.

- Flow and diagrams

  - The process-outline, stack, sequence, and canvas families each own the one type of the same name.

- Charts

  - The chart family owns one type, `chart`, with seven child pages for bar, line, scatter, heatmap, timeline, gantt, and quadrant.

## Page Structure

Every family page follows one skeleton. The deep story of how a component operates lives on the family's own page, not here.

- **Opener**

  - What the family is and which types it owns.

- **Six contract sections**

  - One H2 per element of the Block design contract: state schema, typed actions, doc renderer, agent renderer, theme, agent adapter.

  - Each section states how that element works for this family.

- **Depth**

  - Keep details inline when short, and move deep references to a subpage.

  - Rich text keeps per-type reference pages as subpages, and Charts keeps one child page per chart type.

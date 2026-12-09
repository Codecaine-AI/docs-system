Every block type defines two forms of itself, rendering a visual component in the workbench and a deterministic, greppable markdown form on the agent surface. The vocabulary is the closed set of 24 types that both surfaces speak. Fifteen component families own those 24 types, and their reference pages sit in seven groups.

> **Decision: Twenty-Four Registered Types** — The source of truth is `DOC_BLOCK_TYPES` in docs-model's `doc-schema.ts`, which lists 24 type strings. A small closed vocabulary keeps rendering predictable, the editor learnable, and the agent edit surface enumerable.

The vocabulary transfers intent across software systems, physical builds, plans, and research. Pick the narrowest built-in block that fits the shape. Reserve sandboxed `html` for custom visuals that no typed block covers.

For structured contracts, `state-shape` pairs fields with an example instance, `interaction-surface` lists operations, and `code` holds annotated source evidence. For spatial, layered, or physical layouts, `canvas`, `stack`, `sequence`, `image-grid`, and `html` carry the geometry directly, and `chart` carries numbers and dates. See Writing Lints and Checks for the block check workflow and block-choice.ts for the shape-to-block routing table.

## The Twenty-Four Types

| Type | Family | Purpose |
| --- | --- | --- |
| `paragraph` | rich-text | Rich text prose in delta spans. The default block. |
| `heading` | rich-text | Section heading. `props.level` picks h1 to h6 (default 2). |
| `list-item` | rich-text | Bullet, ordered, or checklist item. `props.checked` marks a task. Child `list-item` blocks create nesting. |
| `callout` | rich-text | Highlighted note. `props.tone` sets color, `props.variant` sets style (eyebrow, hairline, rail, or tab), and `props.kind` names the type. |
| `divider` | rich-text | A horizontal rule separating sections. |
| `image` | rich-text | Image from the bundle's `assets/images/` folder. Props: `src`, `alt`, and `caption`. |
| `image-grid` | rich-text | Ordered images with individual headings, alt text, captions, and responsive columns. |
| `video` | rich-text | Bundle video (`src`) or external URL (`url`). YouTube, Vimeo, and Loom embed privacy-friendly players. |
| `html` | rich-text | Self-contained HTML and CSS artifact in an opaque-origin sandbox. Optional inline scripts. |
| `app-embed` | rich-text | Live view of a repo-declared app in a sandboxed iframe. Carries `app` plus optional `codebase`, `view`, `params`, `title`, `height`, and `poster`. |
| `code` | code | Source code in text. Carries `props.language` plus optional `props.annotations` side notes. |
| `pseudocode` | pseudocode | Algorithm sketch in text. Keywords and calls highlight, and optional `props.diff` reads leading `+/-` markers. |
| `structured-table` | structured-table | Typed table from `props.columns` (`string[]`) and `props.rows` (`string[][]`). |
| `file-tree` | file-tree | Rendered tree of `props.entries`: `{ path, note?, change?, from?, color? }`. |
| `file-explorer` | file-explorer | Editor-sidebar rows of `props.entries` with change badges, plus optional `props.title` and `props.maxRows`. |
| `state-shape` | state-shape | Recursive field tree (`{ name, type?, required?, description?, fields? }`) describing one state record. Optional source link and JSON example. |
| `interaction-surface` | interaction-surface | Operation signatures (`{ name, description?, params?, returns?, kind? }`) describing how a system changes or answers queries. |
| `sequence` | sequence | UML-style sequence diagram. `props.src` (or `sequenceId`) points at a `SequenceDocument`, with optional `props.title`. |
| `canvas` | canvas | Embedded interactive canvas. Carries `props.src` or `props.canvasId` plus an optional view crop. |
| `process-outline` | process-outline | Ordered process outline. `props.steps` holds the recursive step tree with optional note leaves. |
| `stack` | stack | Boundary stack of nested named layers. `props.nodes` holds the layer tree with uses arrows, and optional `props.boundaries` name each boundary rule. |
| `workflow-tree` | workflow-tree | Lane graph of work that forks and merges. `props.lanes` holds the lanes in column order, and `props.nodes` holds the nodes in row order with their parents and status. |
| `call-stack` | call-stack | One code path frame by frame. `props.frames` holds call and branch rows with comment, change, and `path:line` source. |
| `component-tree` | component-tree | Render tree. `props.nodes` holds component, hook, and branch rows with comment, change, and `path:line` source. |
| `chart` | chart | Chart drawn from props. `props.chartType` picks bar, line, scatter, heatmap, timeline, gantt, or quadrant and sets the shape of `props.data`. |

## The Seven Groups

The family pages sit in seven groups. Five groups hold individual block pages, while Canvas and Charts hold one child page per diagram family or chart type.

**The seven block vocabulary groups**

| Group | Blocks |
| --- | --- |
| [Text](#/10-system-design/40-block-vocabulary/10-text) | paragraph, heading, list-item, callout, divider, and structured-table |
| [Media and Embeds](#/10-system-design/40-block-vocabulary/20-media-and-embeds) | image, image-grid, video, html, and app-embed |
| [Code](#/10-system-design/40-block-vocabulary/30-code) | code, pseudocode, state-shape, and interaction-surface |
| [Trees and Paths](#/10-system-design/40-block-vocabulary/40-trees-and-paths) | file-tree, file-explorer, call-stack, and component-tree |
| [Flow and Diagrams](#/10-system-design/40-block-vocabulary/50-flow-and-diagrams) | process-outline, stack, sequence, and workflow-tree |
| [Canvas](#/10-system-design/40-block-vocabulary/60-canvas) | canvas with five child pages (system-map, flow, hierarchy, state-machine, data-model) |
| [Charts](#/10-system-design/40-block-vocabulary/70-charts) | chart with seven child pages (bar, line, scatter, heatmap, timeline, gantt, quadrant) |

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

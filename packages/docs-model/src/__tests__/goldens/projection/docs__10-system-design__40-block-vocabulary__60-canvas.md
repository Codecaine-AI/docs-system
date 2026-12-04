The spatial-canvas family of the Block vocabulary. It owns one type, `canvas`. The block itself is only a reference. The canvas document, its objects, and its schema live in the external canvas system (external/canvas, the vendored sibling project); the doc block points at one canvas and optionally crops it to a named view.

When creating or revising a worked component example, show the relevant state shape with a concrete instance, the real operation signature, and its returned shape beside example data. Use one consistent scenario across all three. Verify fields and return semantics against source. Identify whether the result is a props patch, full state, or response envelope. For void, primitive, or event results, document the actual result or payload instead of inventing an object. Descriptions should add non-obvious information.

Reach for canvas when the question is how things relate: spatial boards, architecture maps, and annotated relationships. Exact exchanges belong to the sequence block, and an end-to-end process flow belongs to process-outline.

The family is the vocabulary's flagship non-default Agent adapter case. The canvas project is the authority, schema truth stays in the canvas package, and every content action forwards there instead of patching doc props.

## Canvas Families

Set the board `family` field to one of five subtypes so `docs_check` enforces its layout budget. Open a child guide for full rules and a live board: System Map, Flow, Hierarchy, State Machine, or Data Model.

**Canvas Families**

| Family | Shape | Budget |
| --- | --- | --- |
| `system-map` | Services, clients, and stores | 9 nodes, 12 arrows, 3 sections |
| `flow` | Ordered steps and branches | 9 nodes, 12 arrows, 3 exits per decision |
| `hierarchy` | Single-parent tree | Depth 4, 12 nodes |
| `state-machine` | States and guarded transitions | 9 states, 12 transitions, 2 self-loops per state |
| `data-model` | Entity cards and crow's-foot wires | 9 entities per section, 8 rows per card |

## Example

A live embed. The sidecar (`./assets/canvases/interaction-surfaces.canvas.json`) is a bundle-local copy of the canvas embedded on Translation layer. `view` crops it to the `one-state-two-readers` section:

<!-- canvas: ./assets/canvases/interaction-surfaces.canvas.json view=one-state-two-readers title="One state, two readers" -->

## State Schema

The props (state.ts) are a closed schema with `additionalProperties: false`, every prop optional:

**CanvasState** — packages/docs-model/src/components/canvas/state.ts#CanvasState

```
canvasId?: string (min length 1)  # Central canvas identity in the canvas system; the docs server cannot route it, so a canvasId-only embed renders an unavailable card.
src?: string (min length 1)  # Sidecar path to a .canvas.json in the docs tree; a ./ prefix resolves against the doc bundle's own assets. The form the server loads and edits.
view?: string  # Stable id of the named container or section the inline viewer crops to.
title?: string  # Display title; overrides the canvas document's own title in the embed.
```

```json
{
  "src": "./assets/canvases/interaction-surfaces.canvas.json",
  "view": "one-state-two-readers",
  "title": "One state, two readers"
}
```

The block carries no text (`carriesText: false`). All state lives in the four props. A block with neither source prop is valid, and the doc renderer shows a missing-source placeholder.

## Typed Actions

The family's five actions are lifted at module load from `CANVAS_AGENT_PATCH_OPERATIONS` in @codecaine-ai/canvas/agent-schema. docs-model reuses the canvas package's schemas and descriptions, and never redefines them.

- The lift

  - Maps each descriptor to a `canvas.<type>` action on the `canvas` block type.

  - `Type.Omit(descriptor.params, ["type"])` strips only the wire envelope's discriminant. Every param schema is otherwise the canvas package's own.

  - Attaches `forward: { authority: "canvas" }` in place of a local `apply`.

- No local apply

  - The dispatcher validates params against the lifted TypeBox schema, then refuses to run the action as a doc op, because the canvas authority handles it (doc-ops.ts). Doc props never change.

**canvas forwarded patch operations**

```
[action] canvas.addObject(object: CanvasObject) -> forwarded to the canvas authority  # Add a fully specified canvas object at its provided geometry; a section requires a nonblank title and known tint.
[action] canvas.updateObject(objectId: string, patch: object) -> forwarded to the canvas authority  # Update an existing canvas object by ID, shallow-merging fields and deep-merging style fields; a resulting section requires a nonblank title and known tint.
[action] canvas.addConnection(connection: CanvasConnection) -> forwarded to the canvas authority  # Add a canvas connection with explicit endpoint object IDs and optional routing metadata.
[action] canvas.addAnnotation(annotation: CanvasAnnotation) -> forwarded to the canvas authority  # Add an annotation targeting a canvas object, connection, or region.
[action] canvas.fitContainerToChildren(containerId: string, padding?: number) -> forwarded to the canvas authority  # Resize a container to enclose its current child objects with optional padding.
```

## Doc Renderer

docs-viewer owns the descriptor but not the pixels: the render calls the host-injected canvas slot, DocsClientProvider's `canvasEmbed` component, with `{ id, canvasId, src, view, title }`. A host with no canvas renderer gets the neutral Canvas embed unavailable card, so the seam ports to any React host.

The workbench wires `StandaloneCanvasEmbed` into the slot as a read-only embed:

- Inline surface

  - An inert `CanvasViewer` renders the real canvas. Drag, pan, and wheel zoom are not captured.

  - `view` fits the viewport to the named container or section's bounds. An unknown id shows a View not found notice.

  - When annotation targeting sets `selectable`, the inline viewer stays live instead of inert, so canvas objects stay selectable.

- Overlay controls

  - Hover or keyboard focus reveals a full-screen button in the top-right corner.

  - Edit in Canvas appears beside it only when the host passes `showEditAction`. Doc edit mode does.

- Full-screen viewer

  - Clicking the inline surface or the button opens a same-window dialog with an interactive viewer. Pan and zoom live here, but canvas mutation does not.

  - Escape or the close action restores the surrounding document in place. Body scroll locks while it is open.

  - The viewer grows from the inline preview over 260 milliseconds and returns over 220 milliseconds. Escape and Close complete the return animation before unlocking document scrolling and restoring focus. Reduced-motion preferences disable the transitions. Published pages use the same motion from their existing preview.

- Editor handoff

  - Edit in Canvas opens Canvas Studio in a new tab, deep-linked to the sidecar (`?src=<sidecar>`), so changing the canvas never discards the reader's document position or unsaved doc state.

- Source resolution

  - `src` loads a `.canvas.json` sidecar through the canvas data layer and validates it with `validateInteractiveCanvasDocument` before rendering.

  - `canvasId: "synthetic"` renders the canvas package's bundled fixture.

  - Any other `canvasId` renders an honest unavailable card with an Open Canvas Studio link, because central boards are not stored in the docs repo.

Canvas paints its text in Inter and IBM Plex Mono, which the workbench loads at startup. When those fonts finish loading, the embed lays the board out again, so labels measured before the fonts arrived take their final widths. The canvas docs cover how canvas measures and wraps its labels, starting from Workspace themes.

In the editor, the slash menu entry is **Canvas** (aliases: diagram, drawing). The block is a non-editable atom leaf. Its node view rebuilds the `DocBlock` and calls the same descriptor render the read surface uses, so the block looks identical in view and edit mode. Edit mode's embed adds the Edit in Canvas action.

## Agent Renderer

The agent view is one HTML-comment reference line: `<!-- canvas: <src-or-canvasId> [view=<view>] [title="<title>"] -->`, or `<!-- canvas: (missing src) -->` when neither source prop is set; `src` wins when both are present. Chosen over a markdown image because a canvas is not an image asset; the comment form greps cleanly on `<!-- canvas:` without being misread as a broken image link.

## Theme

The Theming contract element at its smallest is one registered token. `components/canvas.json` in the active theme folder may set `border`, as one string for both modes or a `{ light, dark }` pair, validated against THEME_TOKEN_REGISTRY. By default that folder is the Global theme at `~/.local/state/codecaine-docs/themes/global/`. A repo `themes/<id>/` folder is active only when the host serves no Global theme.

| Key | CSS variable | Styles |
| --- | --- | --- |
| border | --docs-canvas-border | Missing-embed placeholder border |

The token's CSS default is `var(--border)` (semantic.css), and its one consumer is the doc renderer's missing-embed placeholder. The embedded canvas surface styles itself, because the canvas package owns its own theme. No shipped theme sets a canvas value: `themes/docs-system-classic/components/canvas.json` is empty, and `themes/default/` has no component files.

## Agent Adapter

How agents edit canvas content: the vocabulary's flagship non-default instance of the Agent adapter contract. The external canvas project is the authority: the docs system forwards actions to it and applies nothing locally. The forwarding path exists end to end:

- One action per request

  - `POST /api/ops` accepts a forwarded action only as a single-op batch; mixing one with doc ops is a 400 (routes.ts).

- forwardCanvasAction

  - Loads the doc bundle, checks the doc hash, confirms the target block is a `canvas`, and validates params against the lifted schema.

  - Resolves the block's `src` to a sidecar path under the same doc-directory confinement rules as canvas reads.

  - A `canvasId`-only block fails: “Central canvas references are not routable by this server yet; only sidecar canvases are supported.”

- canvas_apply_patch

  - The canvas-side counterpart of doc ops with the same mutation contract: hash precondition, draft-lock check, apply, revalidate with `validateInteractiveCanvasDocument`, atomic persist, inverse snapshot for undo.

  - `updateObject` shallow-merges fields and deep-merges `style`, mirroring the canvas client reducer.

- Division of labor

  - Reference props (`canvasId`, `src`, `view`, `title`) patch through the generic `updateBlock`. Canvas content only moves through the forwarded `canvas.*` actions.

  - `"canvas"` is a registered entry in the model's KNOWN_AUTHORITIES list, beside `"sequence"`.

- The processing agent

  - Canvas declares an annotation-processing agent of its own, with a context loader and a router. The context loader assembles the canvas file, and the router discovers the agent from the registry.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

- `judge.diagram-readable` (Judge, Advise) checks that flags overlapping labels, clipped text, or illegible layout on rendered PNG.

The sequence component owns one type of the Block vocabulary: `sequence`, the UML-style sequence-diagram block. The block is only a reference: `src` (or `sequenceId`) points at a `SequenceDocument` owned by the external sequence engine (`external/sequence`). Participants, messages, and style never enter the doc. Sequence diagrams are this block's whole territory, and every other diagram type belongs to the canvas block.

When creating or revising a worked component example, show the relevant state shape with a concrete instance, the real operation signature, and its returned shape beside example data. Use one consistent scenario across all three. Verify fields and return semantics against source. Identify whether the result is a props patch, full state, or response envelope. For void, primitive, or event results, document the actual result or payload instead of inventing an object. Descriptions should add non-obvious information.

The family is the vocabulary's flagship non-default agent-adapter case. Its three typed actions carry `forward: { authority: "sequence" }` instead of a local `apply`, so diagram edits route to the sequence engine and come back validated. The JSON document is the source of truth, and a compact text program is the agent-facing projection. Agents rewrite the whole program, and the language carries no styling, no coordinates, and no ids.

## Example

A live block, the login flow from `assets/sequences/login-flow.sequence.json`, followed by the program projection of the same document:

<!-- sequence: ./assets/sequences/login-flow.sequence.json title="Login flow" -->

```
participant 1 text=user kind=actor
participant 2 text=login label="Login page"
participant 3 text=db label="Database server" stereotype=servlet

seq
  1 > 2 text="input(username, password)"
  2 > 3 text="fetch(username, password)"
  alt guard=fetching
    3 --> 2 text="end fetching"
    2 > 1 text=success
  else
    2 --> 1 text="incorrect input"
  opt guard="needs confirmation"
    2 -> 3 text=confirm
  note over=2 text="validates first"
```

## State Schema

`SequenceState` in the component's `state.ts` is a closed schema (`additionalProperties: false`) of three optional props:

**SequenceState** — packages/docs-model/src/components/sequence/state.ts#SequenceState

```
sequenceId?: string (min length 1)  # Central reference to a diagram living in Sequence Studio.
src?: string (min length 1)  # Sidecar path, either docs-root-relative or bundle-relative with a ./ prefix.
title?: string  # Display title.
```

```json
{
  "src": "assets/sequences/login-flow.sequence.json",
  "title": "Login flow"
}
```

- `carriesText: false`

  - The block carries no delta text: participants, messages, fragments, and style live in the referenced `SequenceDocument`, never in block state.

  - The program is a projection of that document, not a stored payload, so nothing diagram-shaped is in the doc to drift.

- `src` over `sequenceId`

  - When both are set, the agent projection and the embed read `src` first.

## Typed Actions

Three actions are lifted at module load from the engine's `SEQUENCE_AGENT_PATCH_OPERATIONS`. Schema truth stays in the sequence package. The lift strips only the envelope discriminant and prefixes the family name. Each rides a `componentAction` op as `sequence.<verb>` and carries `forward: { authority: "sequence" }` instead of a local `apply`, the forwarded shape of Typed actions.

**sequence forwarded patch operations**

```
[action] sequence.setProgram(program: string) -> forwarded to the sequence authority  # Replace diagram structure with a complete whole-program rewrite: every participant and item, never a patch. Styling never appears in the program.
[action] sequence.setStyle(style: SequenceStylePatch) -> forwarded to the sequence authority  # Deep-merge visual style one level: element groups (surface, participant, lifeline, message, activation, fragment, note) merge per-field; null clears a field or a whole group; omitted fields are preserved.
[action] sequence.setTitle(title: string) -> forwarded to the sequence authority  # Set the document title without changing structure or style.
```

`applySequenceOperations` in the engine gives each verb its semantics:

- `setProgram`

  - The program parses with `parseSequenceProgram`. A parse failure rejects the patch with per-line errors.

  - The document's `id` and stored `style` always survive the rewrite.

- `setStyle`

  - `mergeSequenceStyle`: shortcut fields replace, element groups merge per-field, `null` deletes a field or drops a whole group.

- `setTitle`

  - Replaces the title string. Structure and style stay untouched.

### The Program Language

Language essentials: numbers are participant identity. `text=` is a display name. Arrows are `>` sync, `->` async, `-->` return. `alt`/`opt`/`loop` fragments take `guard=` and nest by indentation alone. There is no `end` keyword. `note` attaches `over`/`left`/`right` of a participant. Activations are derived automatically. Styling lives in the document's separate style section, *never* in the program.

```
title "Order distribution"
participant 1 text=order label=Order
participant 2 text=careful label="Careful distributor"
participant 3 text=regular label="Regular distributor"
participant 4 text=messenger label=Messenger

seq
  loop guard="for each line item"
    alt guard="value > $15,000"
      1 > 2 text=dispatch
    else
      1 > 3 text=dispatch
  opt guard="needs confirmation"
    1 -> 4 text=confirm
```

## Doc Renderer

The viewer descriptor renders the block through the host's `renderSequence` slot. With no host wired, a dashed placeholder card names the source instead.

- Slot chain

  - `DocBlockRenderer` builds `renderSequence` from `DocsClientProvider`'s `sequenceEmbed` slot, the sequence counterpart of the canvas embed slot.

  - `resolveBundleSequenceSrc` canonicalizes the src first: a `./` prefix resolves against the doc bundle's own assets, and anything else is docs-root-relative.

- Workbench host

  - `StandaloneSequenceEmbed` loads the sidecar through the serve/export data layer, validates with `validateSequenceDocument`, and renders the read-only `SequenceDiagram`, with no editing and no saving.

  - A `sequenceId` without a `src` renders an Open in Sequence Studio affordance instead of an inline diagram.

  - The inline preview opens a full-screen viewer with Fit and zoom controls. Opening grows from the preview over 260 milliseconds. Close or Escape returns over 220 milliseconds, then restores document scrolling and focus. Reduced-motion preferences disable the transitions. Published pages use the same motion from their existing preview.

- Editor surface

  - The block is a non-editable atom leaf (`docSequence`). The shared atom node view reuses the same descriptor and slot, so edit mode shows the same embed as reading.

### Measured Text

The sequence engine measures every label before it draws it, with `@codecaine-ai/text-measure` unless the host passes its own measurer. `SEQUENCE_TYPOGRAPHY` in the engine's `text.ts` is the one font table that layout and the SVG renderer both read, so measured and painted text use the same font.

- **Fonts**

  - Every label paints in Inter, from 11px stereotypes and guards to the 16px bold title. Participant names use weight 600, and fragment operators use bold.

  - Each `<text>` element sets `text-rendering="geometricPrecision"`, so a scaled diagram keeps the widths layout measured.

- **Wrapping**

  - A note wraps at 140px inside its 160px box at the default 8px note padding, and a long note grows taller instead of wider.

  - A title wraps at the diagram's width and never widens it, and the title band reserves the height of every title line.

  - Columns widen until each message label fits between its lifelines and each note clears the neighbouring lifeline.

- **Re-layout and custom measurers**

  - The workbench embed lays the diagram out again when the bundled fonts finish loading.

  - A host can pass its own measurer as the `measure` argument of `layoutSequence` or `renderSequenceSvgString`. `SequenceDiagram` takes no measurer and lays out with the default metrics.

## Agent Renderer

The markdown projection is one comment line, a greppable reference, not the diagram:

```
<!-- sequence: assets/sequences/login-flow.sequence.json title="Login flow" -->
```

- The comment form

  - `src` wins over `sequenceId` as the source. `title="…"` appends only when a title is set.

  - `<!-- sequence: (missing src) -->` when no source is set.

- Content lives behind the reference

  - An agent that needs the diagram reads the `SequenceDocument` with `sequence_get` and writes back through the forwarded actions.

  - `parseSequenceProgram` and `serializeSequenceProgram` round-trip document and program, so the compact program is the agent-facing text of the diagram.

## Theme

The `sequence` entry of `THEME_TOKEN_REGISTRY` (`theme-folders/index.ts`) registers 15 tokens (10 colors and 5 lengths) in `components/sequence.json`. Those tokens style the embed frame and default diagram colors in the active Global theme at `~/.local/state/codecaine-docs/themes/global/`. Explicit colors in a `SequenceDocument`'s own `style` section still win over theme defaults, edited through `sequence.setStyle`. See Theming for the base theme contract.

- `--docs-sequence-border`

  - The one doc-side hook: the border color of the placeholder card and the embed frame. It is registered as the sequence `border` token and falls back to `--border`.

- Engine-side painting

  - The renderer paints from `--seq-*` CSS variables with its own defaults (`theme.ts`).

  - Document style overrides field by field: shortcut fields (`accent`, `fragmentAccent`, `participantFill`, `scale`) apply first. Per-element groups override them per field.

- One styling channel

  - `setStyle` is the only way style changes, and styling never rides the program.

## Agent Adapter

The flagship non-default case of Agent adapter: the sequence engine is the external authority. The block's actions forward to it instead of patching props locally. Doc-side props (`src`, `sequenceId`, `title`) still edit through the generic ops. Diagram content never does.

A forwarded action travels four steps:

1. The dispatcher validates params against the lifted TypeBox schema. It then refuses to apply the op locally: a forwarded action "cannot be applied as a doc op" (`doc-ops.ts`).

2. `forwardSequenceAction` (`store.ts`) takes over under the doc bundle's path lock: doc-hash precondition first, then the target block must exist and be a `sequence` block.

3. The block's `src` resolves doc-relative to the sidecar path. Only sidecar references route; a central `sequenceId` reference is rejected.

4. `sequence_apply_patch` (`agent-tools.ts`) applies through `applySequenceOperations`, persists atomically, and stores the full prior snapshot as the undo inverse.

- Validation and undo hold for every editor

  - Whether a human, host, or agent edits, every content write goes through the engine's own operations, so schema validation and the inverse snapshot apply no matter who edits.

- A registered authority

  - `"sequence"` is a registered entry in the model's `KNOWN_AUTHORITIES` (`checks.ts`). Boot checks reject any action forwarding anywhere else.

- The processing agent

  - A sequence-specialist processing agent handles the type's annotations. Its context loader assembles the sequence source instead of the doc render alone, and its writeback path is the forwarding above.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Engine | Policy | What It Checks |
| --- | --- | --- | --- |
| `sequence.empty-items` | Rules | Gate | Include at least one message, fragment, or note inside seq |
| `sequence.empty-participants` | Rules | Gate | Declare at least one participant in every sequence sidecar |
| `sequence.src-missing` | Rules | Gate | Set props.src on every sequence block to a bundle-relative ./assets/sequences/<name>.sequence.json sidecar created via docs_component_create |
| `sequence.style-override` | Rules | Gate | Leave sidecar style empty ({}) so sequence diagrams inherit the locked Docs theme |
| `sequence.unreadable` | Rules | Gate | Ensure the referenced sequence sidecar file exists on disk and parses as a valid |
| `crossed-columns` | Rules | Advise | Order busy participants next to each other so arrows do not cross 2 or |
| `joined-calls` | Rules | Advise | Draw one arrow per call instead of joining two calls on one arrow with |
| `leftward-call` | Rules | Advise | Place the first caller in column 1 and each callee to the right of |
| `long-guard` | Rules | Advise | Keep fragment guards to 60 characters or fewer by trimming filler words without dropping |
| `long-label` | Rules | Advise | Keep plain-word message labels to 40 characters or fewer and code calls to 56 |
| `sequence.message-cap` | Rules | Advise | Keep a sequence diagram to 20 messages or fewer and split longer flows into |
| `sequence.participant-cap` | Rules | Advise | Keep a sequence diagram to 6 participants or fewer and split wider flows into |
| `sequence.unused-participant` | Rules | Advise | Remove declared participants that appear in no message or note |
| `judge.sequence-visual-quality` | Judge | Advise | Inspect the rendered sequence PNG for accurate arrow semantics, branch replies, participant clarity, and |

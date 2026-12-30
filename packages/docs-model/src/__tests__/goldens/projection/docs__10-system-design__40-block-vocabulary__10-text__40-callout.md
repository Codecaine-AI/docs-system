Callout highlights short contextual information, including decisions, risks, warnings, and outcomes. It also serves as the vocabulary's safety net because retired or unknown block types become callouts instead of failing validation.

## Examples

The five supported tones are `info`, `decision`, `risk`, `warning`, and `success`. Each example opens with the tone icon and printed label, then a dot, an optional title, and the body. The label uses `kind` when set and the tone name otherwise.

> **INFO** — Tone only, the agent render labels this `INFO`.

> **DECISION: Keep the original available** — Keep the captured source and review history so readers can compare the selected design against its starting point.

> **RISK: Stale revision drift** — A source edit made after capture can conflict with the selected revision. Compare the current file before integrating the design.

> **SUCCESS: Golden renders match** — Tone plus `title`, the title joins the label line in the agent render.

> **Boundary under review: Vocabulary growth** — A free-form kind replaces the tone name in the printed label and in the agent render. The tone still sets the color.

## Styles

`props.variant` accepts eyebrow, hairline, rail, and tab, and a missing or unknown value reads as eyebrow. All four variants render the same rail note, so the examples below look alike. A theme can clear the fill or add a frame to every variant with the tint and hairline knobs.

> **INFO: Eyebrow is the default** — The default variant renders the shared rail note: a 3px tone rail, the icon and label line, and the body.

> **DECISION: Hairline renders the same note** — The variant is stored and stamped as `data-callout-variant`, but it does not change the layout.

> **WARNING: Rail renders the same note** — The tone, not the variant, sets the color of the rail, the icon, and the label.

> **SUCCESS: Tab renders the same note** — Set the tint and hairline knobs in the theme to change the fill or add a frame on every callout.

## State Schema

**CalloutState** — packages/docs-model/src/components/rich-text/state.ts#CalloutState

```
tone?: "info" | "decision" | "risk" | "warning" | "success"  # Sets the color of the rail, icon, and label. Without a kind, the printed label is the tone name, and the agent render falls back to the uppercased tone (default INFO).
kind?: string  # Free-form type name. Replaces the tone name in the printed label and the agent render. Coerced legacy types land their old type name here.
title?: string  # Optional bold title after the label.
variant?: "eyebrow" | "hairline" | "rail" | "tab"  # Stored and stamped as data-callout-variant. Every variant renders the same note. A missing or unknown value reads as eyebrow, and the agent render ignores it.
```

```json
{
  "tone": "warning",
  "kind": "Boundary under review",
  "title": "Vocabulary growth",
  "variant": "hairline"
}
```

Carries delta text (`carriesText: true`) as the callout body.

### The Coercion Target

> **Decision: Retired types never break a corpus** — After legacy `flavour` aliasing, an unknown block type coerces to a callout and stores its old type in `props.kind` when `kind` is absent. Props, text, and children stay intact, and the next save writes the coerced form.

## Doc Renderer

The slash menu lists **Callout** with aliases `note`, `info`, and `tip`. Callout has no input rule, so type `/callout` or convert a line.

Read and edit views share `CalloutDocsBlock` for the rail, icon, label, title, and body. In the editor, ProseMirror owns the body while the head row sits outside editable text. Both views support `info`, `decision`, `risk`, `warning`, and `success`, falling back to `info` on unknown tones.

### Visual Anatomy

Every callout is one rail note: a 3px left rail in the tone color over the tone's soft fill, with no frame by default.

- The first line opens with the tone icon and the printed label in the tone color, at body size and weight 600.

- A `·` separator and the title in ink at the same weight follow the label.

- The body sits below.

- The icon has no tooltip, and the label is always printed.

## Agent Renderer

`> **<label>[: <title>]** — body` where the label is `props.kind` when present, otherwise the uppercased `props.tone` (default `INFO`). Always greppable on the leading token, `grep '> \*\*Decision'` finds every decision callout in a corpus. This page's own decision box renders exactly that way.

## Agent Notes

- Limit warnings and risks to 4 sentences and 40 words, including bullets. Use at most 2 sentences for other tones, including bullets.

  - Keep one or two short bullets inside a titled callout when they support its message.

  - Keep the stop condition and any required approval together in the warning. Put longer procedures and other topics outside.

- Give a title only when it names a fact that the body does not state.

  - The printed label already says the tone, so a title never opens with it, as in "Decided:".

  - Leave the title out when it repeats the body's first sentence.

- Decision records are two parts: a short dated callout stating the call, then an H3 section holding the reasoning and consequences.

  - The callout stays greppable.

  - The section carries the why.

- Prefer `kind` for semantic labels such as `Decision` or `Boundary under review`, and use `tone` for the visual register. The pair encodes decision records across this corpus.

- Callout has no typed actions. Patch `tone`, `kind`, `title`, and `variant` with `updateBlock`, and edit the body with text ops.

## Theme

This block reads `components/callout.json` from the active theme folder, defaulting to the Global theme at `~/.local/state/codecaine-docs/themes/global/`. Each value is one string or a `{ light, dark }` pair validated against `THEME_TOKEN_REGISTRY`, following Theming. In the table, `<tone>` is `info`, `decision`, `warning`, `risk`, or `success`. Each accent defaults to its `--docs-tone-*` role, and `warning` reads `--palette-amber`.

| Key | CSS variable | Styles |
| --- | --- | --- |
| border | --docs-callout-border | Frame color, drawn only when hairlineWidth is above 0px |
| fg | --docs-callout-fg | Body text color |
| <tone>Accent | --docs-callout-<tone>-accent | Rail, icon, and label color per tone |
| <tone>Tint | --docs-callout-<tone>-tint | Fill behind the note, the tone's soft color by default |
| <tone>TitleFg | --docs-callout-<tone>-title-fg | Title color, the ink by default |
| railWidth | --docs-callout-rail-width | Left rail thickness, 3px by default |
| hairlineWidth | --docs-callout-hairline-width | Frame thickness, 0px by default |
| radius | --docs-callout-radius | Corner radius, following the global radius |
| padX | --docs-callout-pad-x | Horizontal padding, 14px by default |
| padY | --docs-callout-pad-y | Vertical padding, 12px by default |
| titleTextSize | --docs-callout-title-text-size | Size of the label and title line, the body size by default |
| titleWeight | --docs-callout-title-weight | Title weight, 600 by default |
| iconSize | --docs-callout-icon-size | Tone icon size, 16px by default |
| bodyTextScale | --docs-callout-body-text-scale | Body size multiplier on the reading size |
| margin | --docs-callout-margin | Space above and below the callout, 20px by default |

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Enforcement | What It Checks |
| --- | --- | --- |
| `structure.callout-focus` | Rules gate | Redundant titles and body limits. Warnings and risks allow 4 sentences and 40 words. Other tones allow 2 sentences. |
| `judgment.callout-message` | Judge gate | Make sure every callout states one clear takeaway that stands out from normal body prose |

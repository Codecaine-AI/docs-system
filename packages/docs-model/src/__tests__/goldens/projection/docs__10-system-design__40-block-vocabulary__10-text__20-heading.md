The section heading of the block vocabulary. Use it to give pages a greppable outline where `docs grep '^## '` finds every second-level section.

## Example

### A Live Level-3 Heading

## State Schema

**HeadingState** — packages/docs-model/src/components/rich-text/state.ts#HeadingState

```
level?: integer 1-6  # Heading depth. An absent level reads as level 2 in the renderer, editor, and agent surface.
```

```json
{
  "level": 3
}
```

Carries delta text (`carriesText: true`) with the full mark set.

## Doc Renderer

The slash menu lists **Heading 1** to **3** at the top level and levels 4 to 6 under **Other Headings**. Input rules convert `#`, `##`, or `###` plus a space at the start of a line. Levels 4 to 6 have no input rule. The editor keeps a `null` sentinel when `level` is absent so editing never writes a spurious `props.level`.

## Agent Renderer

`#` through `######` per `props.level`, followed by the inline text. Out-of-range or non-integer levels fall back to 2 rather than failing.

## Agent Notes

- Set the level with a plain `updateBlock` props patch. This block has no typed actions.

- Keep at most one `level: 1` heading per page, and omit H1 because the page title sits above the body. Use `level: 2` for top-level sections.

## Theme

This block reads `components/heading.json` from the active theme folder, defaulting to the Global theme at `~/.local/state/codecaine-docs/themes/global/`. A repo `themes/<id>/` folder applies only when the host serves no Global theme. Each value is one string or a `{ light, dark }` pair validated against `THEME_TOKEN_REGISTRY`. See Theming for the contract.

| Key | CSS variable | Styles |
| --- | --- | --- |
| `fg` | `--docs-heading-fg` | Heading text color for all levels |
| `weight` | `--docs-heading-weight` | Font weight from 300 to 900 |
| `marginTop` | `--docs-heading-margin-top` | Space above the heading in px |
| `marginBottom` | `--docs-heading-margin-bottom` | Space below the heading in px |
| `h1Size` | `--docs-heading-h1-size` | Level 1 size multiplier in em (default 1.875) |
| `h2Size` | `--docs-heading-h2-size` | Level 2 size multiplier in em (default 1.25) |
| `h3Size` | `--docs-heading-h3-size` | Level 3 size multiplier in em (default 1) |

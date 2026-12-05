The horizontal rule of the block vocabulary: a visual section break with no content of its own.

## Example

The rule below is a live divider block.

---

## State Schema

**DividerState** — packages/docs-model/src/components/rich-text/state.ts#DividerState

No text (`carriesText: false`), which makes it the simplest block in the vocabulary.

## Doc Renderer

The slash menu lists **Divider** (aliases: hr, separator, `---`). Input rule: typing `---` converts the moment the third hyphen lands, with no trailing space, matching Notion. The divider is one of the non-editable atom leaf nodes (`ATOM_BLOCK_TYPES` in the viewer's editor schema), so the cursor steps over it, never into it.

## Agent Renderer

A `---` line.

## Agent Notes

- Insert with a plain `insertBlock`. You have nothing to configure, nothing to act on.

## Theme

This block reads `components/divider.json` from the active theme folder, defaulting to the Global theme at `~/.local/state/codecaine-docs/themes/global/`. A repo `themes/<id>/` folder applies only when the host serves no Global theme. Each value is one string or a `{ light, dark }` pair validated against `THEME_TOKEN_REGISTRY`. See Theming for the contract.

| Key | CSS variable | Styles |
| --- | --- | --- |
| `color` | `--docs-divider-color` | Rule color |
| `thickness` | `--docs-divider-thickness` | Rule thickness in px (0 to 8px) |
| `spacing` | `--docs-divider-spacing` | Vertical margin multiplier in em (default 2) |

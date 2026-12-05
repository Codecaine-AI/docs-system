The default block of the block vocabulary: rich text prose. Anything that is not structurally something else is a paragraph: leads, explanations, and connective tissue between headings and object blocks.

## Example

This paragraph is a live example: it carries **bold**, *italic*, ~~strike~~, and `code` marks, [an outbound link](https://example.com), and a reference chip to Cross-doc linking.

## State Schema

**ParagraphState** — packages/docs-model/src/components/rich-text/state.ts#ParagraphState

Carries delta text (`carriesText: true`). The delta text is an array of spans with optional `bold`, `italic`, `strike`, and `code` marks, a `link` URL, or a reference chip. A reference chip is a shared SpectreRef pointing at a page or code location.

## Doc Renderer

Typing lands in a paragraph by default, and the slash menu lists it as **Text**. Input rules convert `**bold**` and ``code`` as you type. Italic and strike use `Cmd+I`, `Cmd+Shift+S`, and paste conversion instead of typing shortcuts. Selecting text and pressing `Cmd+K` opens the link popover, and pasting a URL applies a link mark.

## Agent Renderer

A paragraph projects as one plain text line. Marks render as markdown with code innermost, formatting in the middle, and links outermost. Each `reference` span prints its insert text and falls back to its path. Empty paragraphs emit no line, and the page root shell skips its own line to render only its children.

## Agent Notes

- Edit through the generic text ops (`updateBlock`, `splitBlock`, `mergeBlocks`). A paragraph has no typed actions and no props to patch.

- An empty paragraph is invisible in `docs render` output. Don't rely on it as a spacer.

## Theme

This block reads `components/paragraph.json` from the active theme folder, defaulting to the Global theme at `~/.local/state/codecaine-docs/themes/global/`. A repo `themes/<id>/` folder applies only when the host serves no Global theme. Each value is one string or a `{ light, dark }` pair validated against `THEME_TOKEN_REGISTRY`. See Theming for the contract.

| Key | CSS variable | Styles |
| --- | --- | --- |
| `fg` | `--docs-paragraph-fg` | Paragraph text color |
| `spacing` | `--docs-paragraph-spacing` | Vertical margin multiplier in em (default 1) |

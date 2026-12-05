The rich-text component owns text flow blocks and media embeds. Text pages and structured-table live here, while media and embed pages live in Media and Embeds.

- paragraph

  - The default flow block.

- heading

  - Section structure, levels 1-6.

- list-item

  - Bullets, numbered lists, and checklist tasks that nest through child blocks.

- callout

  - Toned admonition with a tone icon, a printed label, and an optional title.

    - `props.tone` accepts only `info` (default), `decision`, `risk`, `warning`, or `success`.

    - `props.variant` accepts `eyebrow` (default), `hairline`, `rail`, or `tab`, and all four variants render the same rail note.

- divider

  - Horizontal rule.

The media and embed blocks (image, image-grid, video, html, and app-embed) are documented under Media and Embeds.

- image

  - Bundle-asset image in a framed panel with a full-screen viewer.

- Image Grid groups labeled image comparisons in responsive columns.

- video

  - File or provider-URL embed with caption.

- HTML renders a self-contained HTML/CSS artifact in an isolated iframe.

- App Embed mounts a declared repo app view in a sandboxed iframe.

## Example

The blocks below are live instances of the family's core types, rendered the same way as any corpus content.

### A Level-3 Heading

A paragraph carries **bold**, *italic*, ~~strike~~, and `code` marks, [an outbound link](https://example.com), and a reference chip to the block vocabulary.

- A list item nests through child list-item blocks.

  - A nested list item.

> **Example** — A callout carries a tone, an optional kind and style, and rich text.

---

## State Schema

The family's internal state is rich text: an array of Delta JSON spans in the block's text field. Each span holds a string insert and an optional attributes object. The model uses no HTML and no nested mark tree. Each span either carries an attribute or omits it.

**DeltaSpan** — packages/docs-model/src/doc-schema.ts#DeltaSpan

```
insert: string  # The span text. For a reference span, this string is the label shown to readers.
attributes?: object  # Marks on this span. Canonicalization drops an empty object.
  bold?: true  # Applies bold styling to the span.
  italic?: true  # Applies italic styling to the span.
  strike?: true  # Applies strikethrough styling to the span.
  code?: true  # Renders the span as an inline code chip.
  link?: string  # Outbound URL mark.
  reference?: SpectreRef  # Page or source mention chip holding a kind and repo-relative path.
```

```json
[
  {
    "insert": "Validated by "
  },
  {
    "insert": "validateDocDocument",
    "attributes": {
      "code": true,
      "reference": {
        "kind": "source",
        "path": "packages/docs-model/src/doc-schema.ts"
      }
    }
  },
  {
    "insert": "."
  }
]
```

```json
[
  { "insert": "Read " },
  { "insert": "doc.json", "attributes": { "code": true } },
  { "insert": " with " },
  { "insert": "stable anchors", "attributes": { "bold": true, "italic": true } },
  { "insert": " and a link", "attributes": { "link": "https://example.com/docs" } },
  { "insert": " to " },
  {
    "insert": "the block vocabulary",
    "attributes": {
      "reference": {
        "kind": "doc",
        "path": "10-system-design/40-block-vocabulary"
      }
    }
  },
  { "insert": "." }
]
```
> **L3,5 (Marks):** Rich text is delta spans. Marks are literal true flags when present and absent when off.
> **L6 (Outbound link):** link is the external URL mark on the span that carries it.
> **L11-14 (Reference chip):** reference carries the shared SpectreRef identity for page mentions and canvas links. The span insert sets the visible label.

### The Four Marks

- The boolean marks are `bold`, `italic`, `strike`, and `code`.

- A mark is the literal `true` when present. `false` is a validation error, not a no-op.

- An attributes object left empty after validation is dropped, unmarked text has exactly one encoding.

### Links and Reference Chips

`link` is a non-empty URL string for outbound destinations outside the repo. Pointing at a page or source file uses the `reference` attribute instead. The viewer renders it as a chip and feeds the backlink index.

### SpectreRef, the Shared Reference Identity

```json
{
  "kind": "source",
  "path": "packages/docs-model/src/doc-schema.ts",
  "symbol": "validateDocDocument",
  "line": 194
}
```
> **L2 (Two kinds):** kind is "doc" for pages in the docs tree and "source" for code files.
> **L3 (Repo-relative):** path is always repo-relative — no registry ids, no absolute paths in v1.
> **L4-6 (Optional precision):** symbol, line, and section narrow the target.

> **One link model** — SpectreRef is the single reference identity shared by `doc.json` delta `reference` spans and canvas `links[].target`. It lives in `docs-model` so the canvas package imports it without creating a cycle.

The reference object holds no label text. The span's `insert` string sets the visible label, using the target page's title for page links. See cross-doc linking for linking rules.

### Which Types Carry Text

Each component state definition declares `carriesText` to mark if a block type holds delta text. Delta text holds prose for rich-text flow types. For `code` and `pseudocode`, delta text holds source lines without inline marks.

**Text carriers**

| carriesText | types | what text means |
| --- | --- | --- |
| true | paragraph, heading, list-item, callout | Prose: marks, links, and reference chips all apply. |
| true | code, pseudocode | Source or pseudocode lines. Spans are plain text inserts. |
| false | divider, image, image-grid, video, html, app-embed, structured-table, state-shape, interaction-surface, file-tree, file-explorer, call-stack, component-tree, process-outline, stack, sequence, canvas, chart | No text key. All state lives in typed props. |

## Typed Actions

The rich-text types have one typed action, `list-item.setChecked`, which sets a list item's task state. Task state is the exception to the rule that scalar props change through `updateBlock`, because agents look for a named verb to tick a box. The action returns a props patch, so `updateBlock` with `props.checked` has the same result. Every other rich-text edit uses the generic block ops and delta text edits.

```
[action] list-item.setChecked(checked: boolean) -> ListItemCheckedPatch  # Make a list item a checklist task and set its state. The block keeps its id. The MCP tool is docs_list_item_set_checked.
  checked: boolean  # A true value marks the task done (- [x]), and false marks it open (- [ ]).
  Example call:
    list-item.setChecked({
      checked: true,
    })
  Returns ListItemCheckedPatch:
    checked: boolean  # The new task state. It merges into the block's props, and ordered stays as it was.
  Example:
    {
      "checked": true
    }
```

## Agent Renderer

Outbound, spans project to inline markdown for the agent surface. A reference prints its span text and falls back to its path. The projection omits link syntax so terminal searches match clean text.

Inbound, `markdown-to-delta.ts` tokenizes inline markdown back into spans. An href under `docs/` becomes a `kind: "doc"` reference, a source path becomes `kind: "source"`, and other URLs stay `link` marks. Per-type agent rules live on each child page.

## Theme

Each type has its own theme file, see the Theme section on every type page, and Theming for the system. The contract is Theming.

## Agent Adapter

The family uses the default adapter with no dedicated agent. Edits arrive as generic block operations and delta text updates. Nothing forwards to an external authority. The contract is Agent adapter.

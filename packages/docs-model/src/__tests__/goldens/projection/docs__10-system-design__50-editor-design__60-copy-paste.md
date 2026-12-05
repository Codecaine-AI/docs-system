Copy and paste move typed block structure instead of plain strings. The clipboard carries structured payloads, and every paste saves through ordinary typed operations so nothing bypasses document validation.

## Paste Routing

`DocBlockPaste` in `packages/docs-viewer/src/editor/input/block-paste.ts` routes clipboard slices by content shape and caret position.

| Clipboard Slice | Caret Context | Result |
| --- | --- | --- |
| Closed block slice or multi-block open slice | Empty top-level text block | Replaces the empty block with the pasted top-level run. |
| Closed block slice or multi-block open slice | Block start or end edge | Inserts the run before or after the caret block at top level. |
| Closed block slice or multi-block open slice | Middle of a text block | Splits the block around the pasted top-level run. |
| Closed block slice or multi-block open slice | Nested child, code, or atom interior | Inserts the run after the enclosing top-level block. |
| Single-block open slice or inline text | Any editable text block | Merges marked text into the caret block through default ProseMirror paste. |

## Clipboard Rules

Five rules keep copied blocks intact and untrusted pastes safe.

- **Copy carries structure**

  - A block selection ships a closed, top-level slice: whole blocks, never fragments of a neighbor.

  - Block props, atom text, and references travel as typed JSON payloads in the clipboard markup (`data-block-props`, `data-block-text`, the reference payload), never as lossy HTML alone.

- **Block runs land at top level**

  - An empty caret block gets replaced by the run, edge carets insert before or after, and mid-text carets split the block around it.

  - Pasting never creates accidental nesting. Authors create block depth deliberately.

  - Inline and partial-selection pastes merge into the caret block as marked text.

- **The copy is a new block**

  - Pasted blocks mint fresh ids. The original keeps its identity, so anchors and annotations stay with the source.

- **External content converts**

  - HTML from outside lands as separate typed blocks (headings, paragraphs, list items), not one merged blob.

- **Nothing bypasses the gate**

  - A paste saves as ordinary ops, and the save validates the entire resulting page before bytes reach disk.

  - Malformed clipboard data degrades to plain text instead of writing a span that breaks validation later.

## Design Rationale

Two goals govern the clipboard boundary.

- **Structure is the point**

  - A paste that flattened blocks turns the human surface into a plain text editor. Preserving structure keeps both surfaces consistent.

- **The clipboard is untrusted input**

  - Anything can put anything on a clipboard. Defensive parsing plus the validation gate means the worst paste costs formatting, never document integrity.

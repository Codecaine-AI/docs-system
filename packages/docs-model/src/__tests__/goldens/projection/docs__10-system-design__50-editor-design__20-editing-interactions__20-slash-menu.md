The slash menu turns a typed query into a deliberately small set of block commands. It defines what appears, how the list filters and moves, and where the chosen block lands. The contract preserves familiar AFFiNE interaction metrics while keeping the editor's own runtime and block structure.

## Structure

A slash at the start of an inline run or after whitespace opens the menu. The uninterrupted text between that slash and the caret is the live query.

| Group | Commands |
| --- | --- |
| Basic | Text, Heading 1 to 3, Other Headings (4-6), Bullet list, Numbered list, To-do list, Code Block, and Divider |
| Blocks | Callout, Canvas, Image, Image Grid, and HTML |

### Menu Geometry

The floating panel uses fixed dimensions from the AFFiNE command model.

- The panel is 280px wide and scrolls past a 390px maximum height, with 8px top, bottom, and left padding and 4px right padding.

- Each row is 44px tall with a 28px bordered icon box, a name, and one truncated description line.

- The panel opens 6px below the query range. A submenu opens 12px from its parent row and flips when space is tight.

## Menu Rules

> **Decision: Membership Is Curated** — The slash menu is an authoring policy, not an inventory of every registered block type. A type earns a command only when users insert blank instances directly.

The type registry in Block design and slash-menu membership stay separate contracts. Registering a type adds no slash command automatically.

- **Menu Keys Outrank Editor Keymaps**

  - Arrow Up, Arrow Down, Tab, and Shift-Tab move through the active rows with circular wrap.

  - Arrow Right or Enter opens the selected submenu. Arrow Left closes it and returns control to the parent row.

  - Enter runs the selected action. Escape closes the menu without inserting.

  - When the query has no results, keys pass through to the editor. Backspace keeps the query open so it can match again, and any other key closes it.

- **Commands Preserve Block Structure**

  - A wrapped text command converts the current block in place when the slash query is the whole line. The block keeps its identity.

  - Code and atom commands replace an emptied trigger block because their content shape differs from wrapped text.

  - When text stays before the slash, the new block lands right after the current block as a true sibling. It never enters the child slot.

- **Filtering Keeps One Selection Model**

  - An empty query shows the group-sorted command set. Hover and keyboard movement update the same selected row.

  - A query fuzzy-matches names and aliases, expands submenu contents, ranks matches by substring relevance, and hides group headers so results read as one flat list.

- **Commands Outside the Menu**

  - Data and diagram types (sequence, state-shape, interaction-surface, file-tree, stack, call-stack, component-tree, pseudocode, file-explorer, chart, and app-embed) enter through typed operations rather than blank inserts.

  - Structured-table and process-outline enter through typed operations or existing page content, then edit in place.

  - Video uses a content-driven path: paste or drop a provider URL, or drop a video file onto a host with upload support.

## Design Rationale

Two principles keep the command list predictable.

- **Borrowed Semantics, Local Runtime**

  - The AFFiNE-derived data model, filtering order, keyboard behavior, and measured geometry provide one coherent command interaction instead of locally invented variants.

  - AFFiNE supplies the interaction precedent, not a second editor architecture. The document's block tree and editor runtime stay authoritative.

- **A Small Authoring Vocabulary**

  - Curated membership keeps the human authoring menu small while the registered block vocabulary stays broader.

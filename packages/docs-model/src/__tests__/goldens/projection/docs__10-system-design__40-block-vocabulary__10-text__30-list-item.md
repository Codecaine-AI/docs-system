The list block of the block vocabulary. A list is a run of consecutive `list-item` siblings with no wrapper container. Child `list-item` blocks express nesting instead of indentation markup. Setting `checked` turns an item into a checklist task with a box.

## Example

- A bullet item.

  - A nested item is a child list-item block, not markup.

2. An ordered item (`ordered: true`).

3. Numbering is derived from the sibling run.

A checklist is a run of items with `checked` set.

- [ ] An open task (`checked: false`).

- [x] A done task (`checked: true`).

## State Schema

**ListItemState** — packages/docs-model/src/components/rich-text/state.ts#ListItemState

```
ordered?: boolean  # Set true to render a numbered item. Absent or false renders a bullet.
checked?: boolean  # Task state. Absent renders an ordinary item, false an open task, and true a done task. It works with ordered.
```

```json
{
  "ordered": true,
  "checked": false
}
```

Carries delta text (`carriesText: true`) with the full mark set.

## Doc Renderer

The slash menu lists **Bullet list** and **Numbered list**. Input rules: `-` or `*` plus a space starts a bullet item. A number plus `.` and a space starts an ordered item. Like heading's `level`, the editor keeps an absent `ordered` prop absent across round trips.

A task item draws a box before its text. A done task shows a ticked box and muted text.

- Click the box in the editor to toggle the task.

- The slash menu lists **To-do list**, which starts an open task.

- At the start of a line, `[ ]` or `[x]` plus a space starts an open or a done task.

- Enter on a task item starts a new open task.

- The viewer and published pages show the box, but a click does not toggle it. These read-only surfaces have no op channel.

## Agent Renderer

A `-` bullet, or `1.` numbering when `props.ordered === true`, indented two spaces per nesting depth. Numbering is computed per consecutive run of list-item siblings. A non-list sibling resets the run, so an ordered list always restarts at 1 after an interruption. A list-item's children render as nested list lines (depth + 1) instead of flowing back to depth zero.

A task item adds a box after its marker: `- [ ]` for an open task and `- [x]` for a done task. An ordered task renders as `1. [ ]`. Migration reads GitHub task-list syntax back into `checked`.

## Agent Notes

- To nest, `moveBlock` an item into another item's `children`. Never indent with spaces in the text.

- The renderer computes ordered numbers from sibling position at render time. Blocks store no explicit number.

- Use a checklist to track open and done work, such as an install checklist or a release checklist. Use plain bullets for facts and for steps nobody ticks off.

- Tick a task with `docs_list_item_set_checked` and `{ checked: true }`. An `updateBlock` patch of `props.checked` through `docs_apply_ops` has the same result.

- The flat-hierarchy, packed-bullet, and list-length lint rules skip task items. A checklist can be long, and short imperative items are fine.

## Theme

This block reads `components/list-item.json` from the active theme folder, defaulting to the Global theme at `~/.local/state/codecaine-docs/themes/global/`. A repo `themes/<id>/` folder applies only when the host serves no Global theme. Each value is one string or a `{ light, dark }` pair validated against `THEME_TOKEN_REGISTRY`. See Theming for the contract.

| Key | CSS variable | Styles |
| --- | --- | --- |
| `marker` | `--docs-list-marker-fg` | Bullet dot and ordered counter color |
| `fg` | `--docs-list-item-fg` | List item text color |
| `taskBorder` | `--docs-list-task-border` | Open task checkbox border color |
| `taskFill` | `--docs-list-task-fill` | Done task checkbox fill color |
| `taskCheck` | `--docs-list-task-check` | Done task checkmark color |
| `taskDoneFg` | `--docs-list-task-done-fg` | Done task text color |
| `itemGap` | `--docs-list-item-gap` | Vertical gap between list items in px |

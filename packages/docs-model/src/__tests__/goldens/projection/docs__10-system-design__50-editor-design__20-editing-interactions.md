Editing is the default human surface. Every page opens editable with no separate read mode and no save button. Changes autosave as typed operation batches under the mutation model. This section defines typing, insertion, selection, movement, object editing, and the autosave loop.

## Editing Contract

Four sub-contracts define how human edits behave across the surface.

- **Typing Model**

  - Enter, Backspace, list escape, and Markdown shortcuts preserve the block tree while matching learned Notion behavior.

- **Slash Menu**

  - A curated command surface converts the current block or inserts a true sibling without exposing every registered type.

- **Selection and Movement**

  - A contiguous block band is a real editor selection that copies, cuts, pastes, moves, and deletes as structure.

- **In-Place Editing**

  - Custom node views edit objects inside their rendered surface. Types without one stay read-only atoms changed through typed actions.

## Save Loop

The editor flushes changes automatically by diffing live state against the last saved baseline. Blocks keep stable IDs in the editor, so in-place edits produce minimal updates and no-op edits send nothing. Each batch carries the baseline hash and session ID, emitting only the six generic document ops.

- **Flush triggers**

  - The session flushes after 1 second idle (`AUTO_SAVE_DELAY_MS`) or at a 5-second ceiling under continuous typing (`AUTO_SAVE_MAX_WAIT_MS`).

  - `Cmd/Ctrl+S`, window blur, tab hiding, mode switches, navigation, and unmount call the same flush path.

- **Reconciliation**

  - A successful save advances the diff baseline to the authoritative page without reseeding editor content or moving the cursor.

  - Keystrokes during an in-flight save keep the editor dirty so the next flush saves the remainder. Only a genuinely different refetch reseeds the editor and clears a paused error.

- **Failure keeps the draft**

  - A stale-hash or foreign-lock refusal pauses autosave while keeping the draft intact in the editor. The header shows `Not saved` while dirty or refused, `Saving…` in flight, and `Saved` at rest.

- **Remote changes**

  - A remote change event reloads a clean editor. A dirty or saving editor skips the reload and lets the next hash-checked save handle conflicts.

  - Arriving changes flash changed blocks through the editor's `ChangedFlash` decoration layer, matching the read surface animation.

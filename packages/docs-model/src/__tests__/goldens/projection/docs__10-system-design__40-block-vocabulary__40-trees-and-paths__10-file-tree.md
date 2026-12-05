The file-tree component owns one block type, `file-tree`: the vocabulary's annotated path tree. A flat list of path entries in props renders on both surfaces as a `tree`-command drawing. The drawing has per-entry notes and change markers for describing repo slices and refactors.

> **Authoring Rule** — Pair every worked component example with one real state instance, real operation signature, and real return value. Check every field and return shape against source code.

Use `file-tree` for repo slices, refactor plans, and folder layouts. Use Process Outline for ordered steps, or File Explorer for editor sidebar rows with change badges.

## Example

This live block shows a refactor slice of the file-tree source folder.

```
  packages/docs-model/src/components/file-tree/
  ├── actions/
+ │   └── update-entry.ts
~ ├── agent-view.ts  # tree drawing
> ├── packages/docs-model/src/components/file-tree/render.ts -> lib.ts
  ├── manifest.ts
  └── state.ts  # entry schema + tolerant read
```

## State Schema

**FileTreeState** — packages/docs-model/src/components/file-tree/state.ts#FileTreeState

```
entries: FileTreeEntry[]  # Flat list of path entries. The rendered tree derives from path prefixes.
  path: string  # Slash-separated path with no leading "./". A trailing "/" marks an explicit folder.
  note?: string  # Short annotation rendered after the path.
  change?: "added" | "removed" | "modified" | "renamed"  # Diff marker for the entry.
  from?: string  # Previous path, used with change set to "renamed".
  color?: "gray" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "violet" | "pink"  # Group color from the docs color roster. It gives each top-level folder its own color so readers can tell groups apart. Any other value fails validation.
```

```json
{
  "entries": [
    {
      "path": "packages/docs-model/src/components/file-tree/state.ts",
      "note": "entry schema"
    },
    {
      "path": "packages/docs-model/src/components/file-tree/lib.ts",
      "change": "renamed",
      "from": "packages/docs-model/src/components/file-tree/render.ts"
    }
  ]
}
```

Every fact lives in `entries`, an array of path entries validated by the closed `FileTreeState` schema. The type carries no delta text (`carriesText: false`). The contract is State schema.

- **Path rules**

  - `path` uses `/` separators. `validateTreePath` in `lib.ts` rejects a leading `./`, a leading `/`, and empty segments on every action write.

  - Folders do not have to declare entries of their own. Path prefixes derive parent folders, which carry no note or change state.

  - An entry authored as a file becomes a folder when later entries nest beneath it.

- **Tolerant read**

  - `readFileTreeEntries` skips an entry whose `path` is missing or empty. It drops a wrong-typed `note`, `change`, `from`, or `color` value, and nothing is repaired.

  - Actions match the `path` string literally, so keep paths exact.

> **Gotcha** — Author an explicit folder as `path/` because the trailing `/` is the folder marker. Without it, the entry renders and sorts as a file after folders.

## Typed Actions

Three actions are the type's whole custom write surface.

- `addEntry`

  - Appends to the end of `entries`. A duplicate path is an error.

  - Parameters are `path` plus optional `note`, `change`, and `color`. Set `from` only through `updateEntry`.

- `updateEntry`

  - The action patches `note`, `change`, `from`, or `color` in place. `null` clears a field.

  - `newPath` renames without moving, and the entry keeps its array position. A `newPath` that collides with another entry is an error.

- `removeEntry`

  - Deletes by exact path. A missing path is an error, not a no-op.

**file-tree entry actions**

```
[action] file-tree.addEntry(path: string, note?: string, change?: "added" | "removed" | "modified" | "renamed", color?: "gray" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "violet" | "pink") -> FileTreePatch  # Append a path entry with optional note, change marker, and color to the file tree.
  path: string  # Slash-separated path with no leading "./". A trailing "/" marks an explicit folder.
  note?: string  # Short annotation rendered after the path.
  change?: "added" | "removed" | "modified" | "renamed"  # Diff marker: "added", "removed", "modified", or "renamed".
  color?: "gray" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "violet" | "pink"  # Group color from the docs color roster. A folder color covers its subtree.
  Example call:
    file-tree.addEntry({
      path: "packages/docs-model/src/components/file-tree/actions/update-entry.ts",
      change: "added"
    })
  Returns FileTreePatch:
    entries: FileTreeEntry[]  # Updated flat list of path entries. The rendered tree derives from path prefixes.
      path: string  # Slash-separated path with no leading "./". A trailing "/" marks an explicit folder.
      note?: string  # Short annotation rendered after the path.
      change?: "added" | "removed" | "modified" | "renamed"  # Diff marker for the entry.
      from?: string  # Previous path, used with change set to "renamed".
      color?: "gray" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "violet" | "pink"  # Group color for the entry.
  Example:
    {
      "entries": [
        {
          "path": "packages/docs-model/src/components/file-tree/state.ts",
          "note": "entry schema"
        },
        {
          "path": "packages/docs-model/src/components/file-tree/actions/update-entry.ts",
          "change": "added"
        }
      ]
    }
[action] file-tree.removeEntry(path: string) -> FileTreePatch  # Remove the entry with the exact given path from the file tree.
  path: string  # Exact path of the entry to remove.
  Example call:
    file-tree.removeEntry({
      path: "packages/docs-model/src/components/file-tree/actions/update-entry.ts"
    })
  Returns FileTreePatch:
    entries: FileTreeEntry[]  # Updated flat list of path entries after removal.
  Example:
    {
      "entries": [
        {
          "path": "packages/docs-model/src/components/file-tree/state.ts",
          "note": "entry schema"
        }
      ]
    }
[action] file-tree.updateEntry(path: string, note?: string | null, change?: "added" | "removed" | "modified" | "renamed" | null, from?: string | null, color?: "gray" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "violet" | "pink" | null, newPath?: string) -> FileTreePatch  # Patch an entry's note, change, from, or color in place, or rename it with newPath.
  path: string  # Exact path of the entry to patch.
  note?: string | null  # Replacement note. Pass null to clear.
  change?: "added" | "removed" | "modified" | "renamed" | null  # Replacement change marker. Pass null to clear.
  from?: string | null  # Previous path for a renamed entry. Pass null to clear.
  color?: "gray" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "violet" | "pink" | null  # Replacement group color. Pass null to clear.
  newPath?: string  # New path to rename the entry in place.
  Example call:
    file-tree.updateEntry({
      path: "packages/docs-model/src/components/file-tree/render.ts",
      newPath: "packages/docs-model/src/components/file-tree/lib.ts",
      change: "renamed",
      from: "packages/docs-model/src/components/file-tree/render.ts"
    })
  Returns FileTreePatch:
    entries: FileTreeEntry[]  # Updated flat list of path entries after patching.
  Example:
    {
      "entries": [
        {
          "path": "packages/docs-model/src/components/file-tree/lib.ts",
          "change": "renamed",
          "from": "packages/docs-model/src/components/file-tree/render.ts"
        }
      ]
    }
```

Every `apply` handler is pure. It reads `entries`, returns a props patch `{ entries }`, and revalidates against `FileTreeState` before saving.

## Doc Renderer

`FileTreeDocsBlock` draws the block on the doc surface, in reader and editor alike, as a monospace panel with a File tree head. Each node is one row, and thin guide lines join each row to its parent folder. An empty `entries` array renders a `(no entries)` placeholder. The contract is Doc renderer.

- Ordering

  - Folders sort first at every level, then names in ascending codepoint order. Folder names render semibold with a trailing `/`.

  - The order matches the agent render exactly, so the two surfaces agree by design.

  - A folder with no note, change or color merges into its only child folder, so a chain such as `packages/docs-model/src/` draws as one row. The agent render merges by the same rule.

- Change markers

  - A change tints the row and puts a marker in the gutter. Markers are `+` added (emerald), `-` removed (rose, struck through), `~` changed (amber), and `>` renamed (sky).

  - A renamed row draws the old `from` path struck through, then `→`, then the new name.

- Group colors

  - A folder entry's `color` covers that row and every row beneath it. A descendant's own `color` overrides the inherited one for its subtree.

  - A file entry's `color` covers only that row.

  - The colored folder's name takes the color's ink at a heavier weight.

  - Every row in the group gets colored guide lines, and no row has a background tint at rest.

  - When the pointer is over a row, every row in that row's innermost group gets the color's soft wash. On a row with a change marker, the change tint wins over the group wash.

- Notes

  - `note` renders in one aligned, muted sans column after the names. Each note wraps inside a 60ch cap of its 13.5px face, 506.25px in Inter including its 24px left padding, and is never truncated.

- In the editor

  - `file-tree` is an atom leaf node (`ATOM_BLOCK_TYPES`). It is read-only, rendered by the same `FileTreeDocsBlock` through the shared atom node view.

  - The slash menu has no file-tree entry. File trees enter through agent ops or existing content.

## Agent Renderer

`projectFileTree` renders the same tree as literal text inside a bare fence, the greppable form an agent reads. The Example block above projects to:

```text
  packages/docs-model/src/components/file-tree/
  ├── actions/
+ │   └── update-entry.ts
~ ├── agent-view.ts  # tree drawing
> ├── packages/docs-model/src/components/file-tree/render.ts -> lib.ts
  ├── manifest.ts
  └── state.ts  # entry schema + tolerant read
```
> **L5 (Renamed):** A renamed entry draws the full old path, an ASCII ->, then the new leaf name on one line.
> **L6-7 (Marker padding):** Entries in this tree carry markers, so unmarked lines pad with two spaces and the guides stay aligned.

- Ordering and guides match the doc render. Top-level nodes render flat, with no `.` root line.

- Notes append as `  # note`. Folder names keep the trailing `/`.

- Change markers prefix the line: `+` for `added`, `-` for `removed`, `~` for `modified`, and `>` for `renamed`.

- The projection omits `color`, which is visual only.

- The render is pure and pinned byte-for-byte by goldens. The obligations are Agent renderer.

## Theme

This block's theme file is `components/file-tree.json` in the active Global theme folder at `~/.local/state/codecaine-docs/themes/global/`. Each value is one string or a `{ light, dark }` pair, validated against `THEME_TOKEN_REGISTRY` in `theme-folders/index.ts`. See Theming for the base theme contract.

| Group | Keys | Styles |
| --- | --- | --- |
| Frame and layout | `bg, border, borderWidth, radius, padY, padX` | Panel fill, border, corner radius, and inner padding. |
| Typography | `textSize, lineHeight, folderFg, folderWeight, fileFg, fileWeight` | Row text sizing, line height, and folder or file weights and colors. |
| Notes and guides | `note, noteTextSize, guide, mutedFg` | Aligned note color and size, tree guides, and muted fallback text. |
| Diff states | `added, removed, modified, renamed, changeTint` | Change marker colors, row text tints, and background wash strength. |

`THEME_TOKEN_REGISTRY` registers 21 tokens for `file-tree` (11 colors, 7 lengths, and 3 numbers), which `file-explorer` also reads. Group colors come from the docs color roster, not file-tree theme keys.

## Agent Adapter

The family uses the default adapter with no dedicated agent. All three actions declare `apply`, so edits ride `componentAction` ops like `file-tree.addEntry`. The dispatcher validates parameters and writes an `updateBlock` props patch with its normal inverse, following Agent adapter.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Mode | What It Checks |
| --- | --- | --- |
| `file-tree.duplicate-path` | Rules · Gate | Keep every path unique inside a File Tree or File Explorer block. |
| `file-tree.empty-entries` | Rules · Gate | Include at least one path entry in every File Tree or File Explorer block. |
| `file-tree.path-format` | Rules · Gate | Use repo-relative slash-separated paths with no leading ./ or /, and no empty segments. |
| `file-tree.rename-from` | Rules · Gate | Set a valid repo-relative from path when change is renamed, and omit from otherwise. |
| `file-tree.note-length` | Rules · Advise | Keep each tree entry note to 18 words or fewer (aim for about 10 words). |
| `judge.file-tree-note-value` | Judge · Advise | Write entry notes that state what the file owns instead of restating the file name. |

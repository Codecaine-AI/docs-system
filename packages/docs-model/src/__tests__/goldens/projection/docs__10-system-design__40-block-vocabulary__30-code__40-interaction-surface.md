The interaction-surface component owns `interaction-surface`, the operation list of the block vocabulary. Each block lists named operations that change, query, or observe a state or system. Together with state-shape and annotated code blocks, it documents state first, then operations, then source evidence.

Descriptions must add non-obvious facts about operations, parameters, and returned fields. Omit text that only expands a name or repeats a type. Keep constraints, defaults, side effects, refusal behavior, and lifecycle rules, following the State Shape description rule. Never invent details to fill a blank.

## Write Each Operation

Each operation gives a caller its whole contract: its real name, its kind, every parameter, and an example that runs as written.

- Name an operation by the call that a caller writes, `receiver.method`, such as `DraftLockStore.acquire`.

  - For a tagged-union reducer, write the literal call such as `docPeekReducer(state, { type: "open" })`. The row prints it verbatim without `(…)`.

- Set `kind` on every operation.

  - An operation that creates, renews, deletes, or prunes anything is an action, even when it deletes expired entries only as a side effect.

- Describe each parameter whose name and type do not tell a caller what to pass.

- Give every operation an `exampleCall` with literal values and no variable that the call does not set.

  - Pass each argument that fixes the result, such as a `now` date.

- For an object return, make `returnShape.example` the exact result of that `exampleCall`.

  - When the examples of one surface share state, write them as one scenario in call order.

- For a tagged union, keep fields flat and list the tag's literal values such as `true | false`.

  - Start branch-only field descriptions with the branch condition, such as "Only when ok is true."

## Example

This example starts with one file-tree entry. Adding src/config.ts returns the complete entries props patch. Removing src/index.ts from the same starting state returns an empty entries list. Each example starts independently from FileTreeState.

**FileTreeState** — packages/docs-model/src/components/file-tree/state.ts#FileTreeState

```
entries: FileTreeEntry[]  # Paths are unique, and array order sets render order.
  path: string  # No leading "./". A trailing "/" marks an explicit folder.
  note?: string  # Short inline note printed beside the path.
  change?: "added" | "removed" | "modified" | "renamed"  # Optional diff marker rendered as a badge.
  from?: string  # Previous path when renamed.
  color?: "gray" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "violet" | "pink"  # Group color. A folder color carries to its subtree.
```

```json
{
  "entries": [
    {
      "path": "src/index.ts"
    }
  ]
}
```

**file-tree entry operations**

```
[action] file-tree.addEntry(path: string, note?: string, change?: "added" | "removed" | "modified" | "renamed", color?: "gray" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "violet" | "pink") -> FileTreeEntriesPatch  # Duplicate paths are rejected. Returns the props patch, not the action success envelope.
  path: string  # Slash-separated path without leading "./". A trailing "/" marks an explicit folder.
  note?: string  # Short annotation rendered after the path.
  change?: "added" | "removed" | "modified" | "renamed"  # Change marker rendered as a badge.
  color?: "gray" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "violet" | "pink"  # Group color. A folder color carries to its subtree.
  Example call:
    file-tree.addEntry({
      path: "src/config.ts",
      change: "added",
    })
  Returns FileTreeEntriesPatch:
    entries: FileTreeEntry[]  # The complete replacement list after the operation.
      path: string  # No leading "./". A trailing "/" marks an explicit folder.
      note?: string  # Short inline note printed beside the path.
      change?: "added" | "removed" | "modified" | "renamed"  # Optional diff marker rendered as a badge.
      from?: string  # Previous path when renamed.
      color?: "gray" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "violet" | "pink"  # Group color. A folder color carries to its subtree.
  Example:
    {
      "entries": [
        {
          "path": "src/index.ts"
        },
        {
          "path": "src/config.ts",
          "change": "added"
        }
      ]
    }
[action] file-tree.removeEntry(path: string) -> FileTreeEntriesPatch  # Removes only the exact matching path. Returns the props patch.
  path: string  # Exact path of the entry to remove.
  Example call:
    file-tree.removeEntry({
      path: "src/index.ts",
    })
  Returns FileTreeEntriesPatch:
    entries: FileTreeEntry[]  # The complete replacement list after the operation.
      path: string  # No leading "./". A trailing "/" marks an explicit folder.
      note?: string  # Short inline note printed beside the path.
      change?: "added" | "removed" | "modified" | "renamed"  # Optional diff marker rendered as a badge.
      from?: string  # Previous path when renamed.
      color?: "gray" | "red" | "orange" | "yellow" | "green" | "teal" | "blue" | "violet" | "pink"  # Group color. A folder color carries to its subtree.
  Example:
    {
      "entries": []
    }
```

## State Schema

**InteractionSurfaceState** — packages/docs-model/src/components/interaction-surface/state.ts#InteractionSurfaceState

```
title?: string  # Optional bold caption above the surface.
operations: Operation[]  # Operation signatures in authored order.
  name: string  # Operation signature name, for example "file-tree.addEntry".
  description?: string  # Constraints or behavior not already clear from the signature.
  params?: Field[]  # Shared recursive Field nodes. Pass false on the optionality flag to mark an optional parameter.
    name: string  # Parameter name shown in the signature and ledger.
    type?: string  # Type text rendered in the type column.
    required?: boolean  # Set false for optional. Omitted marks a mandatory parameter.
    description?: string  # Factual constraint or meaning shown when the row opens.
    fields?: Field[]  # Nested parameter fields. The node recurses.
  returns?: string  # Return type name or primitive yielded by the operation.
  kind?: "action" | "query" | "event"  # Omitted defaults to action. All three kinds show a badge.
  returnShape?: ReturnShape  # Known object result. Omit for void, primitives, or an unsubscribe callback.
    fields: Field[]  # Uses the same recursive field nodes as State Shape.
    example?: string  # JSON instance of the returned object.
  exampleCall?: string  # Code text of one real call with literal values shown beside open parameters. An empty string is dropped.
```

```json
{
  "title": "file-tree, entry operations",
  "operations": [
    {
      "name": "file-tree.removeEntry",
      "description": "Remove the entry with the given path from the file tree.",
      "params": [
        {
          "name": "path",
          "type": "string",
          "required": true,
          "description": "Exact path of the entry to remove."
        }
      ],
      "returns": "FileTreeEntriesPatch"
    }
  ]
}
```

No text (`carriesText: false`), every fact lives in the two props above. The schema is closed (`additionalProperties: false` at every level). Definitions live in packages/docs-model/src/components/interaction-surface/state.ts.

- `params` uses the shared recursive `Field` node from packages/docs-model/src/components/shared/field.ts. Setting `required: false` marks optional, and omitted or `true` marks a required field.

- `kind` is a closed vocabulary, `"action" | "query" | "event"`, and omitted reads as action.

- Model-side reads are tolerant: `readInteractionSurfaceOperations` skips malformed entries instead of failing the block, and always returns fresh objects.

## Typed Actions

Three actions keep the `operations` array updated. The surface below documents itself from a starting state holding only `file-tree.addEntry`.

**interaction-surface operation actions**

```
[action] interaction-surface.addOperation(name: string, description?: string, params?: Field[], returns?: string, kind?: "action" | "query" | "event", returnShape?: ReturnShape, exampleCall?: string) -> InteractionSurfacePatch  # Append a new operation to the surface. Rejects duplicate operation names.
  name: string  # Unique operation name within this block.
  description?: string  # Behavior, refusals, and side effects not shown by the signature.
  params?: Field[]  # Ordered parameter Field definitions for the operation.
  returns?: string  # Type name or primitive returned by the operation.
  kind?: "action" | "query" | "event"  # Category badge: action, query, or event. Defaults to action.
  returnShape?: ReturnShape  # Structured object return contract and matching JSON example.
    fields: Field[]  # Returned object fields using recursive Field nodes.
    example?: string  # Valid JSON string matching the exact result of exampleCall.
  exampleCall?: string  # One real call with literal values. Pass a non-empty string or omit it.
  Example call:
    interaction-surface.addOperation({
      name: "file-tree.removeEntry",
      params: [{ name: "path", type: "string" }],
      returns: "FileTreeEntriesPatch",
      kind: "action",
    })
  Returns InteractionSurfacePatch:
    operations: Operation[]  # The complete replacement operation list, not only the added operation.
      name: string  # Unique operation name.
      description?: string  # Operation behavior and refusals.
      params?: Field[]  # Parameter Field nodes.
      returns?: string  # Return type text.
      returnShape?: ReturnShape  # Structured object return contract and matching JSON example.
      exampleCall?: string  # One real call with literal values.
      kind?: "action" | "query" | "event"  # Operation category badge.
  Example:
    {
      "operations": [
        {
          "name": "file-tree.addEntry",
          "kind": "action"
        },
        {
          "name": "file-tree.removeEntry",
          "params": [
            {
              "name": "path",
              "type": "string"
            }
          ],
          "returns": "FileTreeEntriesPatch",
          "kind": "action"
        }
      ]
    }
[action] interaction-surface.updateOperation(name: string, patch: object) -> InteractionSurfacePatch  # Patch an existing operation in place. Pass null on optional patch keys to clear them.
  name: string  # Exact name of the operation to update.
  patch: object  # Partial operation fields to update or clear with null.
    name?: string  # New unique operation name.
    description?: string | null  # Updated description text, or null to clear it.
    params?: Field[] | null  # Replacement parameter list, or null to clear parameters.
    returns?: string | null  # Updated return type text, or null to clear it.
    returnShape?: ReturnShape | null  # Updated object return contract, or null to clear it.
    exampleCall?: string | null  # One real call with literal values, or null to remove it.
    kind?: "action" | "query" | "event" | null  # Updated kind badge, or null to reset to action.
  Example call:
    interaction-surface.updateOperation({
      name: "file-tree.removeEntry",
      patch: { description: "Removes only the exact matching path." },
    })
  Returns InteractionSurfacePatch:
    operations: Operation[]  # The complete replacement operation list after patching.
      name: string  # Unique operation name.
      description?: string  # Operation behavior and refusals.
      params?: Field[]  # Parameter Field nodes.
      returns?: string  # Return type text.
      returnShape?: ReturnShape  # Structured object return contract and matching JSON example.
      exampleCall?: string  # One real call with literal values.
      kind?: "action" | "query" | "event"  # Operation category badge.
  Example:
    {
      "operations": [
        {
          "name": "file-tree.addEntry",
          "kind": "action"
        },
        {
          "name": "file-tree.removeEntry",
          "description": "Removes only the exact matching path.",
          "params": [
            {
              "name": "path",
              "type": "string"
            }
          ],
          "returns": "FileTreeEntriesPatch",
          "kind": "action"
        }
      ]
    }
[action] interaction-surface.removeOperation(name: string) -> InteractionSurfacePatch  # Remove the operation with the given name from the surface.
  name: string  # Exact name of the operation to remove.
  Example call:
    interaction-surface.removeOperation({
      name: "file-tree.removeEntry",
    })
  Returns InteractionSurfacePatch:
    operations: Operation[]  # The complete replacement operation list after removal.
      name: string  # Unique operation name.
      description?: string  # Operation behavior and refusals.
      params?: Field[]  # Parameter Field nodes.
      returns?: string  # Return type text.
      returnShape?: ReturnShape  # Structured object return contract and matching JSON example.
      exampleCall?: string  # One real call with literal values.
      kind?: "action" | "query" | "event"  # Operation category badge.
  Example:
    {
      "operations": [
        {
          "name": "file-tree.addEntry",
          "kind": "action"
        }
      ]
    }
```

- Operation names are the identity keys: `addOperation` refuses a name that already exists, and `updateOperation` refuses a rename onto an existing name.

- Action parameters validate against the shared `FieldSchema` and clone to plain JSON with only defined keys.

- Operation order is document order, `addOperation` appends and `updateOperation` patches in place, so curated ordering survives edits.

- Every action returns a props patch of the full `{ operations }` array.

## Doc Renderer

On the doc surface, reader and editor alike, the block renders through `InteractionSurfaceBlock`, in the linked-panels family it shares with state-shape and code. The descriptor reads props strictly: any malformed operation renders the invalid-block placeholder instead of a partial card.

- Operations sit as rows in one dark panel under the surface title, in authored order.

- A closed row shows `receiver.method(…) → ReturnType` and ends in a kind chip with the kind icon and the word action, query, or event.

  - A return type too long for the row wraps under the name.

  - Hovering or focusing the operation name opens a tooltip with the kind badge and the operation purpose.

- An open operation shows a Parameters card and a Returns card. Each card lists fields on the left and shows code on the right, the authored `exampleCall` or the example return object.

- **Descriptions appear only when they add information**

  - Clicking a described parameter opens its text under the type. The header Descriptions switch opens every description on the page.

  - The operation purpose shows in the tooltip on the operation name.

  - Nested fields hang off their parent with the file tree's elbow connectors.

  - A separate output section shows the returned object name, its recursive fields on the left, and a JSON example on the right.

- Linking.

  - Each operation uses its own link group because line numbers restart per operation and keys can otherwise collide.

  - Hovering or focusing a parameter row lights its matching signature lines and the reverse.

  - A click pins with the same wash and rail and no ring. Escape or a click outside every linked row clears the pin.

- Descriptions

  - Parameter and return rows reuse the State Shape ledger. Each row shows name and type until clicked, and shares the page-wide Descriptions switch.

  - The operation purpose and kind badge share one tooltip on the operation name. Print media prints both inline under the name.

  - Each operation fits one name column to its longest name, up to 32ch, and each code pane fits its widest line, up to 48 columns. A long returned-example array folds to its first item and a `… N more` button, as in State Shape.

  - Both blocks share one ledger pattern, so readers learn the row toggle one time and closed rows stay one line tall.

In the editor the type is a non-editable atom leaf node (`DocInteractionSurface`). The node view runs the same descriptor render, so read and edit views look the same. Surfaces have no slash-menu entry and enter through agent ops or existing content.

## Agent Renderer

The markdown render is an optional `**<title>**` bold line, then a bare fence with one signature line per operation, in document order.

- The signature line is `[kind] name(param: type, optional?: type) -> returns  # description`.

  - Every line has the `[kind]` prefix, and an operation with no kind prints `[action]`.

  - The `-> returns` and `# description` tails print only when present.

- When any parameter has a description or nested fields, every parameter adds an indented field line beneath the signature.

  - A `returnShape` adds a named Returns section, recursive fields, and the supplied example.

  - A name that is already a call, such as `docPeekReducer(state, { type: "open" })`, prints as written and always lists its parameters as lines.

- Operation names stay fully dotted in the agent projection. Human-readable card headings never change stored operation identities.

```text
[query] table.rowCount() -> number  # How many rows the table has
[action] table.addRow(cells: string[], index?: number) -> StructuredTablePatch  # Insert a row
  cells: string[]  # One markdown cell per column
  index?: number  # Insert position in [0, rows.length]
```

## Theme

This block reads `components/interaction-surface.json` from the active theme folder, defaulting to the Global theme at `~/.local/state/codecaine-docs/themes/global/`. Each value is one string or a `{ light, dark }` pair validated against 40 tokens in `THEME_TOKEN_REGISTRY` (22 colors, 15 lengths, and 3 numbers). Untouched `--docs-interaction-*` colors inherit from `--docs-shape-*`, `--docs-ink`, or `--syntax-*`. See Theming for the contract.

| Key | CSS variable | Styles |
| --- | --- | --- |
| <kind>Fg | --docs-kind-<kind> | Kind chip foreground for action, query, or event |
| <kind>Line | --docs-kind-<kind>-line | Kind chip border color for action, query, or event |
| <kind>Soft | --docs-kind-<kind>-soft | Kind chip soft background fill for action, query, or event |
| border, bg, rule | --docs-interaction-border/bg/rule | Panel border, surface fill, and row dividers |
| titleFg, headerFg | --docs-interaction-title/header-fg | Surface title ink and operation name ink |
| columnHeadFg | --docs-interaction-column-head-fg | Parameters and Returns section label color |
| sigName, sigType, sigPunct | --docs-interaction-sig-* | Signature parameter name, type, and punctuation colors |
| noteName, noteType, noteFg | --docs-interaction-note-* | Ledger field name, type, and description colors |
| childRule | --docs-interaction-child-rule | Elbow connectors for nested parameter and return fields |
| radius, borderWidth, ruleWidth | --docs-interaction-radius/width | Panel corner radius and frame or hairline widths |
| padX, headerPadY, rowPad | --docs-interaction-pad-x, --docs-interaction-header-pad-y, --docs-interaction-row-pad | Horizontal inset, operation row padding, and ledger row padding |
| indent | --docs-interaction-indent | Per-level indent for nested parameter and return fields (8 to 48px) |

Content uses the shared field ledger and the code theme's syntax colors. A ledger type colors string literals, numbers, keywords, keys, and punctuation by role, the same way State Shape does. Only the kind badge varies by kind. Linking uses the shared linked-panels behavior.

## Agent Adapter

The family uses the default adapter: no agent of its own, and nothing forwards to an external authority. The contract is Agent adapter.

Edits arrive as generic doc ops, and the three typed actions ride `componentAction` (see mutation model). In packages/docs-model/src/doc-ops.ts, the kernel resolves the action, validates parameters, and runs `apply()`. The returned `{ operations }` patch commits through `updateBlock`, preserving the block id and undo inverse.

## Operation Kinds

Actions change state or trigger work, queries read without mutating, and events describe observation callbacks. These kinds are visual categories, not separate runtime mechanisms. A subscription can return an unsubscribe function. That return value is separate from the event payload delivered to the callback.

The query example uses the real DocsStore.docGet operation from packages/docs-server/src/store.ts and agent-tools.ts. Its success result includes the document, revision hash, Markdown projection, and bundle path. Failure returns ok: false, status, and detail. The example below is a successful read of a minimal document.

**DocDocument** — packages/docs-model/src/doc-schema.ts#DocDocument

```
schemaVersion: 1  # Stored schema format version, literal 1.
id: string  # Stable unique identifier for the document bundle.
title: string  # Page title rendered above the body and in navigation.
root: string  # ID of the root block inside blocks.
blocks: Record<string, DocBlock>  # Flat map of block IDs to DocBlock records.
```

```json
{
  "schemaVersion": 1,
  "id": "example",
  "title": "Example",
  "root": "root",
  "blocks": {
    "root": {
      "id": "root",
      "type": "paragraph",
      "props": {},
      "text": [
        {
          "insert": "Example state."
        }
      ],
      "children": []
    }
  }
}
```

**Document Observation**

```
[query] DocsStore.docGet(path: string) -> DocGetResult  # Read one document bundle with its revision hash and markdown projection. Fails with ok: false and status 404 when missing.
  path: string  # Bundle path relative to this store's docs root.
  Example call:
    DocsStore.docGet("example")
  Returns DocGetResult:
    ok: true  # Literal true on successful read.
    doc: DocDocument  # Parsed DocDocument object read from disk.
    hash: string  # Revision hash passed as expected_hash on the next edit.
    markdown: string  # Agent-facing markdown projection of the document.
    bundlePath: string  # Normalized bundle path relative to the docs root.
  Example:
    {
      "ok": true,
      "doc": {
        "schemaVersion": 1,
        "id": "example",
        "title": "Example",
        "root": "root",
        "blocks": {
          "root": {
            "id": "root",
            "type": "paragraph",
            "props": {},
            "text": [
              {
                "insert": "Example state."
              }
            ],
            "children": []
          }
        }
      },
      "hash": "7e01e3ded8ac40dea291baff1a553f41e968a5eb5d804557aedadb4c5446b9dd",
      "markdown": "",
      "bundlePath": "example"
    }
[event] DocsStore.subscribeChanges(listener: (event: DocsChangeEvent) => void) -> () => void  # Subscribe to in-process change notifications. Call the returned function to unsubscribe.
  listener: (event: DocsChangeEvent) => void  # Callback invoked after each committed document write.
    event: DocsChangeEvent  # Change notification payload passed to the listener.
      path: string  # Bundle path of the changed document.
      changedIds: string[]  # Block IDs changed by the write.
      patchId: string  # Unique ID of the committed patch.
      actor: string  # Identity of the actor that wrote the change.
  Example call:
    const unsubscribe = DocsStore.subscribeChanges((event) => {
      console.log(event.path, event.changedIds);
    });
```

**DocsChangeEvent** — packages/docs-server/src/docs-events.ts#DocsChangeEvent

```
path: string  # Bundle path of the changed document.
changedIds: string[]  # Block IDs changed by the committed patch.
patchId: string  # Unique identifier of the applied patch.
actor: string  # Actor label such as external-agent, undo, or session id.
```

```json
{
  "path": "example",
  "changedIds": [
    "root"
  ],
  "patchId": "example-edit",
  "actor": "external-agent"
}
```

DocsChangeEvent is the callback payload, not the subscription return object. The example uses the in-process publishChange and subscribeChanges contract in packages/docs-server/src/docs-events.ts.

## Approved Design and Reuse

The current layout reuses State Shape's field ledger, typography, and thin separators. Closed rows show a kind chip and a purpose tooltip so static pages distinguish actions, queries, and events. Open rows pair Parameters and Returns ledgers beside their code panes.

Design history lives in the component's `design/approval.json` record. The shared dark code-panel ledger replaced earlier all-amber headers and blue query fills.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Enforcement | What It Checks |
| --- | --- | --- |
| interaction-surface.duplicate-operation | Rules gate | Keep every operation name unique within an Interaction Surface block |
| interaction-surface.empty-operations | Rules gate | Include at least one operation in every Interaction Surface block |
| interaction-surface.example-missing | Rules gate | Give every Interaction Surface operation a concrete exampleCall |
| interaction-surface.field-shape | Rules gate | Name each parameter and return field by its real key and nest child fields cleanly |
| interaction-surface.operation-description | Rules gate | Give every operation a non-empty description stating behavior, refusals, and side effects |
| interaction-surface.return-example-json | Rules gate | Make returnShape.example valid JSON with every required return field and no undeclared keys |
| interaction-surface.returns-prose | Rules gate | Keep returns to a type name or primitive, never prose conditions |
| interaction-surface.param-description | Rules advise | Add a short factual description to non-obvious parameters and returned fields |
| judge.interaction-surface-kind-and-examples | Judge advise | Set kind accurately (query for reads, action for writes, event for listeners) with matching examples |

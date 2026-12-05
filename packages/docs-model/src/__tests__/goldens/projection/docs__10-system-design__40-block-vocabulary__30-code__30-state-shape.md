The state-shape component owns `state-shape`, the object-shape block of the block vocabulary. Each block carries a recursive field tree, an optional source link, and an optional JSON example beside the tree.

State comes first in system docs. A `state-shape` block pairs the schema with an example instance. An interaction-surface lists the operations, and annotated code blocks hold real source evidence.

## Field Descriptions

Write field descriptions only when they add facts beyond the name, type, nesting, and optionality. Keep constraints, units, defaults, ownership, null meaning, side effects, or lifecycle rules. Omit restatements like `Record identifier` for `recordId`, and never invent semantics to fill a blank. The same rule applies to Interaction Surface parameters and returned fields.

## Example

This live example pairs a compact theme shape with its linked JSON pane. The block's own schema sits under State Schema below.

**TableTheme**

```
accent: string  # Accent rule color.
headerBg?: string | { light, dark }  # Header row background as one value or a light/dark pair.
slider?: object  # Numeric control metadata.
  kind: "color" | "length" | "number"  # Control category that picks the style rail widget.
  max?: number  # Upper bound of the slider range.
```

```json
{
  "accent": "#6d4cf0",
  "headerBg": {
    "light": "#f5f2ff",
    "dark": "#262040"
  },
  "slider": {
    "kind": "length",
    "max": 24
  }
}
```

Starting with the TableTheme field definition above, call state-shape.addField with field { name: "enabled", type: "boolean" }. Omit path and index to append at the root. StateShapeFieldsPatch below names the returned props object. It is not the action success envelope.

**Edit the Field Definition**

```
[action] state-shape.addField(field: Field, path?: string, index?: integer) -> StateShapeFieldsPatch  # Rejects duplicate sibling names. Omitted path and index append at the root.
  field: Field  # Field node to insert into the tree.
    name: string  # Unique among siblings.
    type?: string  # Type text rendered in the type column.
    required?: boolean  # Set false for optional. Omitted marks a required field.
    description?: string  # Non-obvious fact shown when the field row opens.
    fields?: Field[]  # Nested child fields following the same Field contract.
  path?: string  # Dot-path of the parent field. Empty or omitted selects the root.
  index?: integer  # Zero-based insert position among siblings. Omitted appends.
  Example call:
    state-shape.addField({
      field: {
        name: "enabled",
        type: "boolean",
      },
    })
  Returns StateShapeFieldsPatch:
    fields: Field[]  # The complete replacement field list, not only the added field.
      name: string  # Unique among siblings.
      type?: string  # Type text rendered in the type column.
      required?: boolean  # Set false for optional. Omitted marks a required field.
      description?: string  # Non-obvious fact shown when the field row opens.
      fields?: Field[]  # Nested child fields following the same Field contract.
  Example:
    {
      "fields": [
        {
          "name": "accent",
          "type": "string",
          "description": "Accent rule color."
        },
        {
          "name": "headerBg",
          "type": "string | { light, dark }",
          "required": false,
          "description": "Header row background as one value or a light/dark pair."
        },
        {
          "name": "slider",
          "type": "object",
          "required": false,
          "description": "Numeric control metadata.",
          "fields": [
            {
              "name": "kind",
              "type": "\"color\" | \"length\" | \"number\"",
              "description": "Control category that picks the style rail widget."
            },
            {
              "name": "max",
              "type": "number",
              "required": false,
              "description": "Upper bound of the slider range."
            }
          ]
        },
        {
          "name": "enabled",
          "type": "boolean"
        }
      ]
    }
```

**StateShapeFieldsPatch** — packages/docs-model/src/components/state-shape/actions/add-field.ts#addField

```
fields: Field[]  # The complete replacement field list, not only the added field.
  name: string  # Unique among siblings.
  type?: string  # Type text rendered in the type column.
  required?: boolean  # Set false for optional. Omitted marks a required field.
  description?: string  # Non-obvious fact shown when the field row opens.
  fields?: Field[]  # Nested child fields following the same Field contract.
```

```json
{
  "fields": [
    {
      "name": "accent",
      "type": "string",
      "description": "Accent rule color."
    },
    {
      "name": "headerBg",
      "type": "string | { light, dark }",
      "required": false,
      "description": "Header row background as one value or a light/dark pair."
    },
    {
      "name": "slider",
      "type": "object",
      "required": false,
      "description": "Numeric control metadata.",
      "fields": [
        {
          "name": "kind",
          "type": "\"color\" | \"length\" | \"number\"",
          "description": "Control category that picks the style rail widget."
        },
        {
          "name": "max",
          "type": "number",
          "required": false,
          "description": "Upper bound of the slider range."
        }
      ]
    },
    {
      "name": "enabled",
      "type": "boolean"
    }
  ]
}
```

## State Schema

All state lives in typed props defined by `StateShapeState` in `packages/docs-model/src/components/state-shape/state.ts`, following State schema. The type carries no delta text (`carriesText: false`).

**StateShapeState** — packages/docs-model/src/components/state-shape/state.ts#StateShapeState

```
name?: string  # Bold header-line label, usually the type name.
description?: string  # Prose summary of the shape. Omitted from the markdown projection.
source?: object  # Defining source location rendered as a suffix on the header line.
  path: string  # Repo-relative path of the defining source file.
  symbol?: string  # Symbol within that file rendered as a #symbol suffix.
fields: Field[]  # The recursive field tree in authored order.
  name: string  # Sibling-unique field name used by dot-path addressing.
  type?: string  # Type text drawn in the code theme's type color with literal and punctuation highlighting.
  required?: boolean  # Set false to mark optional with a ? suffix. Omitted or true marks a required field.
  description?: string  # One-liner rendered as a # suffix in markdown.
  fields?: Field[]  # Child fields rendered two spaces deeper. The node recurses.
example?: string  # JSON text of an example instance rendered in the linked example pane.
```

```json
{
  "name": "StateShapeState",
  "source": {
    "path": "packages/docs-model/src/components/state-shape/state.ts",
    "symbol": "StateShapeState"
  },
  "fields": [
    {
      "name": "name",
      "type": "string",
      "required": false,
      "description": "Bold header-line label."
    },
    {
      "name": "source",
      "type": "object",
      "required": false,
      "fields": [
        {
          "name": "path",
          "type": "string"
        },
        {
          "name": "symbol",
          "type": "string",
          "required": false
        }
      ]
    }
  ]
}
```

- `fields` is mandatory. `name`, `description`, `source`, and `example` are optional, and `additionalProperties: false` rejects unknown props.

- `Field` is the shared recursive node in `packages/docs-model/src/components/shared/field.ts` used by interaction-surface parameters. Setting `required: false` marks optional, and omitted or `true` marks a required field.

- A custom post-schema check enforces sibling-unique names at every level for dot-path addressing, and checks that `example` parses as JSON.

- Reads are tolerant. `readStateShapeFields`, `readStateShapeExample`, and `readStateShapeSource` skip malformed entries instead of throwing.

## Typed Actions

Four actions instantiate the Typed actions contract element. Parameters validate against each action's TypeBox schema before `apply()` runs. Each action returns a shallow props patch, either `{ fields }` or `{ example }`.

- Dot-path addressing over sibling-unique names:

  - `"operations.params"` names the `params` field under `operations`.

  - `""` or an omitted path names the root `fields` array.

- `state-shape.addField` inserts a field under the parent at `path`, defaulting `index` to the end so authored order survives edits. Duplicate sibling names are rejected.

- `state-shape.updateField` patches the field at `path`: `patch.name` renames (uniqueness re-checked), `null` clears `type`/`required`/`description`, and `patch.fields` replaces the whole subtree, `null` removes it.

- `state-shape.removeField` removes the field at `path` together with its entire subtree.

- `state-shape.setExample` sets or clears the example. The string must parse as JSON, `null` clears it.

**state-shape actions**

```
[action] state-shape.addField(field: Field, path?: string, index?: integer) -> StateShapeFieldsPatch  # Insert a field under the parent named by path. Index defaults to the end.
  field: Field  # The field node to insert.
    name: string  # Unique field name among siblings.
    type?: string  # Type text rendered in the type column.
    required?: boolean  # Set false for optional. Omitted marks a required field.
    description?: string  # Factual description shown when the row opens.
    fields?: Field[]  # Nested child fields following the same Field contract.
  path?: string  # Dot-path of the parent field. Empty or omitted inserts into the root fields array.
  index?: integer  # Insert position among the parent's fields. Defaults to the end.
  Example call:
    state-shape.addField({
      path: "slider",
      field: {
        name: "step",
        type: "number",
        description: "Slider increment size.",
      },
    })
  Returns StateShapeFieldsPatch:
    fields: Field[]  # The complete replacement field list, not only the added field.
      name: string  # Unique among siblings.
      type?: string  # Type text rendered in the type column.
      required?: boolean  # Set false for optional. Omitted marks a required field.
      description?: string  # Factual description shown when the row opens.
      fields?: Field[]  # Nested child fields following the same Field contract.
  Example:
    {
      "fields": [
        {
          "name": "slider",
          "type": "object",
          "fields": [
            { "name": "step", "type": "number", "description": "Slider increment size." }
          ]
        }
      ]
    }
[action] state-shape.updateField(path: string, patch: object) -> StateShapeFieldsPatch  # Patch the field at path. Rename with patch.name, clear scalar props with null, and replace or clear child fields with patch.fields.
  path: string  # Dot-path of the field to patch, for example "operations.params".
  patch: object  # Partial field update. Pass patch.name to rename and null to clear optional keys.
    name?: string  # Replacement name. Must stay unique among siblings.
    type?: string | null  # New type text, or null to clear it.
    required?: boolean | null  # New optionality flag, or null to reset to default.
    description?: string | null  # New description text, or null to clear it.
    fields?: Field[] | null  # Replacement child field list, or null to remove nested fields.
  Example call:
    state-shape.updateField({
      path: "slider.step",
      patch: { required: false },
    })
  Returns StateShapeFieldsPatch:
    fields: Field[]  # The complete replacement field list, not only the edited field.
      name: string  # Unique among siblings.
      type?: string  # Type text rendered in the type column.
      required?: boolean  # Set false for optional. Omitted marks a required field.
      description?: string  # Factual description shown when the row opens.
      fields?: Field[]  # Nested child fields following the same Field contract.
  Example:
    {
      "fields": [
        {
          "name": "slider",
          "type": "object",
          "fields": [
            { "name": "step", "type": "number", "required": false, "description": "Slider increment size." }
          ]
        }
      ]
    }
[action] state-shape.removeField(path: string) -> StateShapeFieldsPatch  # Remove the field at path together with its entire subtree.
  path: string  # Dot-path of the field to remove, for example "operations.params".
  Example call:
    state-shape.removeField({
      path: "slider.step",
    })
  Returns StateShapeFieldsPatch:
    fields: Field[]  # The complete replacement field list after removal.
      name: string  # Unique among siblings.
      type?: string  # Type text rendered in the type column.
      required?: boolean  # Set false for optional. Omitted marks a required field.
      description?: string  # Factual description shown when the row opens.
      fields?: Field[]  # Nested child fields following the same Field contract.
  Example:
    {
      "fields": [
        { "name": "slider", "type": "object", "fields": [] }
      ]
    }
[action] state-shape.setExample(example: string | null) -> StateShapePatch  # Set or clear the JSON example rendered beside the field tree. Non-null strings must parse as JSON.
  example: string | null  # JSON text of an example instance, or null to clear the example pane.
  Example call:
    state-shape.setExample({
      example: "{\"accent\":\"#6d4cf0\"}",
    })
  Returns StateShapePatch:
    example?: string  # Updated JSON example text rendered in the linked example pane.
  Example:
    {
      "example": "{\"accent\":\"#6d4cf0\"}"
    }
```

## Doc Renderer

`StateShapeBlock` renders one dark code panel with a header, a field ledger, and an Example pane. The panel is a code surface, so it stays dark on both the light and the dark page. It takes the code theme's colors, as Code Colors From Your Editor describes. At 560px wide or more, the ledger and the Example pane sit side by side, and each pane has 16px of inner padding.

- Tree pane

  - The header shows the shape name in monospace and, at the right, the source as `file#Symbol`. Hover or keyboard focus on the source opens the full `path#Symbol` in a tooltip.

  - Every field row shows a name and a type.

    - The name takes the key color with a punctuation-colored `?` right after it when the field is optional.

    - A field without `?` is a required field, and the block prints no legend line for this.

  - A name of several words, such as `kind "command" adds`, colors a quoted word as a string literal and each later word as a keyword.

  - Nested fields hang off their parent with the file tree's elbow connectors, a tee for a middle child and an end for the last child.

  - The name column fits the longest name at its depth, from 10ch to 8ch past the 24ch of `--docs-shape-name-width`. In a block narrower than 560px, the knob alone caps it.

- Example pane

  - The example pretty-prints through the shared `printJsonLines` canon with no line numbers. An object or array folds onto one line when that line fits in 42 columns.

    - `exampleFolds` folds an array of 3 or more items when its items after the first take 8 or more lines. A folded array shows its first item and a `… N more` button, and the chevron on its opening line opens or closes it.

  - JSON token toning is deterministic, a tiny line tokenizer over the canonical print, no highlight.js.

  - A long line soft-wraps instead of scrolling, and each key stays on the line of its value.

    - In a block 560px wide or more, the pane fits its widest line, up to 48 columns and 56% of the block.

  - A path value whose parts are 32 characters or shorter breaks only after a `/`.

  - A wrapped string value with no space continues under the first character inside its opening quote.

- Cross-linking

  - Field rows and example lines link by field dot-path. Array indices normalize away, so a field matches its path at every array position.

  - Hover or pin paints the field's full extent in both panes with the link wash and the left rail.

    - A pin draws no ring around each line, so a pinned span reads as one section.

    - Activating an ancestor lights its whole brace-to-brace range.

  - Escape clears the pin. A click outside every linked row and line also clears it.

  - Without an example the card is the single-pane tree, nothing linkable.

- Props read

  - The descriptor reads `fields` and `source` strictly: any malformed entry renders the invalid-block placeholder.

  - The renderer reads `example` tolerantly and falls back to the single-pane tree on invalid JSON. Schema validation catches invalid JSON at authoring time.

- Descriptions

  - A row hides its description until the reader opens the row.

    - A click on a described row opens its description under its type, and a second click closes it.

    - The row toggle is a button with `aria-expanded`, and a chevron shows on hover. A row without a description has no toggle.

  - The Descriptions switch at the right of the header shows every description in every ledger on the page.

    - The switch shows only its track, and its label Descriptions slides out over 320 ms on hover or keyboard focus. Reduced motion turns the slide off.

    - The switch value lives in memory only, so a reload turns it off. Interaction Surface ledgers read the same switch.

  - While a described row is closed, a string-literal union of 4 or more values shows its first 2 values and a muted `+N`. A row without a description shows its whole union.

  - An open description sits beside its type at a ledger width of 600px or more, and under the type below that. Each backtick span in a description renders as inline code.

  - Static markup, such as a published page, has no JS to run a toggle. It prints every description beside its type and shows no switch.

  - Print media, which PDF export uses, prints every description and every union value, so an exported page carries them all.

In the editor the block is a ProseMirror atom leaf (`docStateShape`) rendered read-only through the shared `AtomBlockView`, the same `StateShapeBlock` output as the reader. The block has no slash-menu entry. Instances enter through agent ops or existing content.

## Agent Renderer

The Agent renderer projects each block as deterministic markdown in three parts.

1. The header line prints `**<name>**` with ` — <path>#<symbol>` when a source exists. Without a name, the source stands alone as `— <path>`.

2. A bare fence prints one line per field with two-space nesting indent: `<name><? when required: false>: <type>  # <description>`.

3. When a valid `example` exists, a blank line and a `json` fence pretty-printed by `printJsonLines` follow. Tolerant reads drop invalid JSON instead of crashing.

Projected, the live Example above is the header line `**TableTheme**` plus this field fence:

```text
accent: string  # Accent rule color.
headerBg?: string | { light, dark }  # Header row background as one value or a light/dark pair.
slider?: object  # Numeric control metadata.
  kind: "color" | "length" | "number"  # Control category that picks the style rail widget.
  max?: number  # Upper bound of the slider range.
```

The example value projects as the following `json` fence.

```json
{
  "accent": "#6d4cf0",
  "headerBg": {
    "light": "#f5f2ff",
    "dark": "#262040"
  },
  "slider": {
    "kind": "length",
    "max": 24
  }
}
```

## Theme

The Theming contract sets `components/state-shape.json` in the active theme folder. By default that folder is the Global theme at `~/.local/state/codecaine-docs/themes/global/`, with repo `themes/<id>/` used only when no Global theme is served. Each token validates against the `state-shape` entry of `THEME_TOKEN_REGISTRY` in `packages/docs-workbench/web/src/theme/theme-folders/index.ts`. The registry defines 30 tokens (12 colors, 16 lengths, and 2 numbers), with representative tokens listed below:

| Key | CSS variable | Styles |
| --- | --- | --- |
| border | --docs-shape-border | Card border color |
| bg | --docs-shape-bg | Card background color |
| name | --docs-shape-name | Field names in the key syntax color |
| type | --docs-shape-type | Field types in the type syntax color |
| muted | --docs-shape-muted | Type punctuation and union pipes |
| optionalFg | --docs-shape-optional-fg | Optional ? marker color |
| rule | --docs-shape-rule | Header underline, row dividers, and pane split hairlines |
| headerBg | --docs-shape-header-bg | Header row background color |
| headerFg | --docs-shape-header-fg | Header row text color |
| headerRule | --docs-shape-header-rule | Header bottom rule color |
| descFg | --docs-shape-desc-fg | Open description text color |
| childRule | --docs-shape-child-rule | Elbow connectors of nested fields |
| rowPad | --docs-shape-row-pad | Field row vertical padding (0 to 24px, default 5px) |

Linking styles come from `components/linking.json` and apply to every linked panel. They set `zebra` (`--docs-zebra`), `highlight` (`--docs-link-bg`), and `pin` (`--docs-link-pin`).

## Agent Adapter

The type uses the default adapter, no agent of its own. The contract is Agent adapter. The four typed actions ride `componentAction` ops in the doc-op vocabulary (`packages/docs-model/src/doc-ops.ts`).

- A `componentAction` names the registry key (`"state-shape.addField"`), resolves the action, validates parameters, and runs `apply()` against the target block.

- The returned props patch runs through the existing `updateBlock` path. Merge semantics are single-sourced, the block id is preserved, and the inverse is the usual `updateBlock` inverse.

- Structural edits ride the generic ops, `insertBlock`, `updateBlock`, `deleteBlock`, `moveBlock`. `splitBlock` and `mergeBlocks` never apply: the type carries no text.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Enforcement | What It Checks |
| --- | --- | --- |
| state-shape.example-consistency | Rules gate | Include every required field in props.example and omit keys not declared in props.fields |
| state-shape.example-missing | Rules gate | Include a valid JSON example instance in props.example on every State Shape that lists fields |
| state-shape.field-description | Rules gate | Give every State Shape field and nested child field a non-empty description |
| state-shape.name | Rules gate | Set props.name to the type or record name on every State Shape |
| state-shape.source | Rules advise | Set props.source to the defining repo-relative file path and symbol when backed by source |
| judge.state-shape-description-value | Judge advise | Start each field description with a real fact such as format, unit, default, constraint, or null meaning |

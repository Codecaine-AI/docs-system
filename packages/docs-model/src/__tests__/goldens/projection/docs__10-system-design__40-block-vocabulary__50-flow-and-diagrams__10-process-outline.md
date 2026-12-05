Process Outline explains an ordered process through nested steps and short supporting notes. The stored steps form a typed recursive tree. Notation supplies the import and agent projection forms.

> **Authoring Rule** — For API examples, show real state, real operation signatures, and real return values checked against source code. Ordinary process docs only show the outline and context.

It is the vocabulary's third diagram type, and the three split by question:

- canvas

  - Spatial relationships between shapes, links, and embeds.

- sequence

  - Shows exact exchanges, naming who sends what to whom in order.

- `process-outline`

  - End-to-end phases, nested actions, and short clarification notes.

- file-tree

  - Not a diagram type, but the adjacent call: reach for it when the nested structure is files, not steps.

Two sibling types answer narrower questions: call-stack for one code path frame by frame, and component-tree for which component renders which.

## Example

This example describes the Melee harness run loop. It contains four phases, nested actions, and two supporting notes.

```process-outline
Run Mode
     -> Get Epoch-size Candidates From the Ranked Worker System
          -> Exclude locked, cooled-down, or unschedulable work
          -> Keep enough ready work to feed the worker pool
     -> Drain the Epoch With Workers
          -> Start workers through the kernel until the epoch drains
          -> Give each worker its own isolated worktree
          > workers produce tentative evidence
          > the epoch boundary makes the map authoritative again
     -> Complete the Epoch
          -> Run the full build
          -> Move every item to its authoritative lane
     -> Continue
          -> Repeat until the operator stops or reaches the run bound
```

## Notation

Process-outline notation is the block's plain-text form. `serializeProcessOutline` writes it and `parseProcessOutline` parses it in `lib.ts`, ignoring blank lines:

- Root line

  - A line without an arrow starts a flow. Author one named process per block, nest its phases below it, and put separate processes in separate blocks.

- `-> step / => step`

  - An arrow line (`->`) is one step, and `=>` marks a step matching a real trace event. A trace-marked root also starts with `=>`.

- Indentation = sublayers

  - A line's depth is the rank of its indent width among the distinct widths seen so far, sorted ascending.

  - Irregular indentation still nests, and a depth already assigned never changes when a new width appears later.

- Backticks

  - A backtick-wrapped span is a code value. The render gives it a code chip.

- `> note`

  - A `>` line is a clarification note on the step above it, not a step of its own.

  - Consecutive `>` lines group into one note block, and each line renders as its own aside behind a dash.

## Writing Rules

Write one named process per outline. Nest its phases beneath that shared parent so readers can follow one connected tree. Give independent processes separate diagrams. Steps and supporting notes each carry one bite-sized action or idea.

The `process-outline.single-parent` lint enforces one named non-note root with at least one action child at completion. Empty or unfinished outlines stay editable in drafts, and completion checks reject them. The parser still opens older multi-root data for repair.

### Steps, Notes, and Trace Events

Three rules govern steps, clarification notes, and trace markers:

- **Mark the trace events**

  - An outline reads as the trace skeleton plus its smaller pieces: mark the steps that correspond to real trace events with `=>`.

  - Keep unmarked steps to the connective flow between those events. Do not narrate code.

- **Verb-first steps**

  - Write one concrete, present-tense action per arrow line, usually ten words or fewer. Split compound sentences or separate actions into distinct steps.

  - Never join two verbs with "and" in one step. "Sort the paths and take one lock per path" is two steps.

  - Move explanations into notes. Keep conditions that decide if an action runs explicit in the step or its parent.

  - Write the root title and each phase as a short Title Case label, and keep substeps as sentence-case actions. The `process-outline.phase-title-case` lint enforces this.

- **Prose lives in notes**

  - Keep each supporting note to one useful fact about its step. A note gives a reason, a limit or an expected result, and never repeats the step.

  - A note never states an action that the code takes, such as a write, a skip or a report entry. That action is a step.

  - Put a note directly under the step it explains. A note about a step with substeps is that step's first child, not a line after its last substep.

  - Notes are prose leaves and never carry children. Promote a note with substructure to a step.

### Branches, Loops, and Source Fidelity

Five rules govern control flow, source alignment, and code chips:

- **Branches hold their actions**

  - Write a branch as a parent step that opens with its trigger: `If`, `When`, `Otherwise`, `Unless` or `On failure`. Nest every action that the trigger governs under it.

  - Give each outcome its own triggered branch step, such as "When every step succeeds". Never list exclusive outcomes as sibling steps.

  - Give every trigger its own branch step, even when it governs one action. Never fold a trigger into an action step, such as "Throw when no brief matches", or into a note.

  - End a failure branch with where control goes next, such as return or stop. Omit it after a throw.

  - Name what fails, such as "If judgePage throws", never "On failure". Group routine checks that share one exit.

- **Loops hold their body**

  - Open a loop parent step with `For each`, `While`, or `Repeat`. Nest repeating steps inside it, and keep single-run steps outside.

  - Name the loop bound after `For each`, `While`, or `until`. For ranges, state both ends and if the range includes the last value.

  - Name every filter the code applies, such as "each file with a new test failure".

  - Put every step that works on one item, such as "the page", inside the loop that names that item. When the code loops over the items twice, show two loops.

  - Open a repeating phase title with a loop keyword, such as "For Each Kept File". A prose note cannot make a phase a loop.

- **Match the source**

  - Take each step, trigger, count and order from the source files. Check each condition in the code before you write it as a trigger.

  - Nest a step that runs only after an earlier condition under that condition's branch.

  - Keep the outline at the reader's working level. Name the operations the brief requests, and leave out helper calls, bookkeeping, and logging.

  - State which paths produce conditional fields, such as a field set only on entry failure.

  - When the brief requests a short page, keep the outline to about 30 lines, with one step per operation.

- **Backticks are the only chip syntax**

  - Use backticks for code identifiers and actors such as Worker or Operator. A chip's text colour follows what the code is, and one chip can hold several words.

  - Name an actor when it changes, not on every step.

- **Split relentlessly**

  - Split compound actions into steps and keep explanations in short notes. Every step and note is visible by default, so never rely on truncation.

Compare one overloaded step with short actions and a separate explanation:

```process-outline
Before
     -> Start a worker in an isolated worktree to isolate tentative evidence, and retry if the build fails
```

```process-outline
After
     -> Start a `Worker` in an isolated worktree
     > the worktree keeps tentative evidence off the authoritative map
     -> Run the full build
     -> Retry the item one time when the build fails
```

A loop holds the steps that repeat, and each branch holds the steps that its trigger governs:

```process-outline
Drain One Epoch
     -> For Each Ready Item in the Epoch
          -> Start a `Worker` in an isolated worktree
          -> Run the full build
          -> When the build passes
               -> Move the item to its authoritative lane
          -> When the build fails
               > the failed worktree never changes the map
               -> Retry the item one time
               -> If the retry fails
                    -> Mark the item blocked
                    -> Go to the next item
     -> Close the Epoch
          -> Write the epoch report
```

## State Schema

The state schema stores the complete outline in typed props:

**ProcessOutlineState** — packages/docs-model/src/components/process-outline/state.ts#ProcessOutlineState

```
steps: ProcessOutlineStep[]  # Recursive step tree, the block's entire state.
  text: string  # Step text. Backticks mark code values.
  kind?: "step" | "note"  # "note" marks a clarification leaf. Omitted reads as "step".
  trace?: boolean  # Marks a step corresponding to a real trace event. Notes cannot carry this flag.
  steps?: ProcessOutlineStep[]  # Nested substeps. Notes never carry them.
```

```json
{
  "steps": [
    {
      "text": "Run the builder",
      "trace": true,
      "steps": [
        {
          "text": "Read the approved brief"
        },
        {
          "text": "Edit the allowed source"
        },
        {
          "text": "Only the captured renderer can change.",
          "kind": "note"
        }
      ]
    }
  ]
}
```

- `ProcessOutlineState` in packages/docs-model/src/components/process-outline/state.ts defines a closed schema with one prop, `steps`. `additionalProperties: false` rejects anything else.

- Each recursive step contains text, an optional kind, an optional trace flag, and optional child steps. An omitted kind means step.

- A heading above the outline supplies its title. Notation is generated for import and projection rather than stored alongside the tree.

- Validation rejects children or trace marks on notes. Notes are explanatory leaves.

- Depth derives from nesting. The document stores no layout geometry.

  - The type carries no delta text (`carriesText: false`).

  - The tolerant reader skips malformed entries and returns fresh objects.

## Typed Actions

Five actions instantiate the Typed actions contract element:

**process-outline actions**

```
[action] process-outline.setSteps(steps: ProcessOutlineStep[]) -> ProcessOutlinePatch  # Swap the entire ordered step tree for the given steps. Parse process-outline notation with parseProcessOutline to build a tree from text.
  steps: ProcessOutlineStep[]  # Complete replacement step tree. An empty array empties the process outline.
  Example call:
    process-outline.setSteps({
      steps: [{ text: "Run Mode", steps: [{ text: "Run the full build" }] }]
    })
  Returns ProcessOutlinePatch:
    steps: ProcessOutlineStep[]  # Recursive step tree, the block's entire state.
      text: string  # Step text. Backticks mark code values.
      kind?: "step" | "note"  # "note" marks a clarification leaf. Omitted reads as "step".
      trace?: boolean  # Marks a step corresponding to a real trace event. Notes cannot carry this flag.
      steps?: ProcessOutlineStep[]  # Nested substeps. Notes never carry them.
  Example:
    {
      "steps": [
        {
          "text": "Run Mode",
          "steps": [{ "text": "Run the full build" }]
        }
      ]
    }
[action] process-outline.insertStep(path: integer[], text: string, kind?: "step" | "note", trace?: boolean) -> ProcessOutlinePatch  # Insert a step at an index path. The last element is the insert position among the addressed sibling list.
  path: integer[]  # Index path. [i] inserts among roots, and [a, ..., i] inserts under the step addressed by the prefix.
  text: string  # Step text. Backticks mark code values.
  kind?: "step" | "note"  # Step kind. "note" is a clarification leaf, and default is "step".
  trace?: boolean  # Marks a step corresponding to a real trace event. Notes cannot carry this flag.
  Example call:
    process-outline.insertStep({
      path: [0, 1],
      text: "Move every item to its authoritative lane"
    })
  Returns ProcessOutlinePatch:
    steps: ProcessOutlineStep[]  # Updated recursive step tree after insertion.
  Example:
    {
      "steps": [
        {
          "text": "Run Mode",
          "steps": [
            { "text": "Run the full build" },
            { "text": "Move every item to its authoritative lane" }
          ]
        }
      ]
    }
[action] process-outline.setStepText(path: integer[], text: string, trace?: boolean) -> ProcessOutlinePatch  # Replace the text of the step at an index path.
  path: integer[]  # Index path of the step, for example [0, 2] for the third child of the first root.
  text: string  # Replacement step text. Backticks mark code values.
  trace?: boolean  # Set or clear the trace mark. Omit to preserve it. Notes cannot be trace-marked.
  Example call:
    process-outline.setStepText({
      path: [0, 0],
      text: "Run the full test suite",
      trace: true
    })
  Returns ProcessOutlinePatch:
    steps: ProcessOutlineStep[]  # Updated recursive step tree after text replacement.
  Example:
    {
      "steps": [
        {
          "text": "Run Mode",
          "steps": [{ "text": "Run the full test suite", "trace": true }]
        }
      ]
    }
[action] process-outline.removeStep(path: integer[]) -> ProcessOutlinePatch  # Remove the step at an index path together with its entire subtree.
  path: integer[]  # Index path of the step to remove, for example [0, 2].
  Example call:
    process-outline.removeStep({ path: [0, 1] })
  Returns ProcessOutlinePatch:
    steps: ProcessOutlineStep[]  # Updated recursive step tree after removal.
  Example:
    {
      "steps": [
        {
          "text": "Run Mode",
          "steps": [{ "text": "Run the full test suite", "trace": true }]
        }
      ]
    }
[action] process-outline.moveStep(from: integer[], to: integer[]) -> ProcessOutlinePatch  # Move the step at from (with its subtree) to the insert position to. Resolves to after detaching the step.
  from: integer[]  # Index path of the step to move.
  to: integer[]  # Insertion index path (last element is insert position), resolved after detaching the step.
  Example call:
    process-outline.moveStep({ from: [0, 1], to: [0, 0] })
  Returns ProcessOutlinePatch:
    steps: ProcessOutlineStep[]  # Updated recursive step tree after moving the step.
  Example:
    {
      "steps": [
        {
          "text": "Run Mode",
          "steps": [
            { "text": "Move every item to its authoritative lane" },
            { "text": "Run the full build" }
          ]
        }
      ]
    }
```

- Parameters validate against the action's TypeBox schema before `apply()` runs. Each action returns a shallow props patch.

- setSteps replaces the entire tree with validated steps. Agents can also use the individual step actions.

- An index path walks child arrays from the root, such as `[0, 2]` for the third child of the first root. An insertion path ends with the insert position.

- `process-outline.moveStep` resolves `to` after the moved step is detached, so a move within one sibling list uses post-removal indices.

- Invalid paths and insertions beneath notes return validation issues.

## Doc Renderer

`ProcessOutlineDocsBlock` renders the Doc renderer contract in five parts.

- Render loop

  - `readProcessOutlineSteps` derives depth-computed nodes from the step tree, and the viewer never parses notation. Each root step draws as a panel whose head strip shows the flow tile and the root text.

  - The panel follows the page, light on the light page and dark on the dark page. It is not a code surface.

  - A lone outline shrinks to its content, capped at the wide lane, and its step lines wrap at 60ch.

  - Consecutive outlines share one width, the widest of the run, which `equal-width.ts` measures.

  - A block with no steps renders the placeholder line `empty process outline — no steps yet`.

- One neutral rail

  - A 1.5px rail drops from each parent and ends in a plain file-tree elbow before each child. The elbow is a short tick with no arrowhead.

  - Indentation and line height set the geometry, and each elbow meets the middle of its step's first line. The tick stops `--docs-process-outline-arrow-gap` short of the text, 4px by default.

  - Depth reads from indent, not colour, so every depth shares one rail colour. The light rail is `color-mix(in srgb, var(--docs-ink) 45%, var(--docs-panel))`, and the dark rail is `color-mix(in srgb, var(--docs-ink) 75%, transparent)`.

  - The trunk continues only toward a later step, so a trailing note hangs free. The first phase hangs from the panel's head rule.

  - Every geometry and size value reads a `--docs-process-outline-*` style-rail token, with its light default as the fallback. The suffixes are `indent`, `row-gap`, `branch-gap`, `root-gap`, `arrow-gap`, `line-height`, `stroke`, `text-size`, `root-text-size`, and `empty-text-size`.

  - The six depth tokens, `cycle-1` to `cycle-6`, tint only the note accent and the selection, never a rail or an elbow.

- Hierarchy by weight

  - The root title renders in ink at weight 600, and each phase, a first-level step with substeps, at weight 700. A deeper step with its own substeps renders at weight 500, and a leaf step at weight 400.

  - A loop opener (`Repeat`, `While`, `For each`) or a branch opener (`If`, `When`, `Otherwise`, `Unless`, `On failure`) at the start of a step renders as a keyword in any case. So does `until` inside a `Repeat` step.

  - Backticks render typed code chips, and a multi-word span stays one chip. `chipKind` in `packages/docs-viewer/src/components/typed-chip.ts` picks the kind, and `typedChipVsCodeColorCss` colours it through `light-dark()` with Light+ and Dark+.

  - Two Light+ chip colours are darkened to keep 4.5:1 contrast on the chip fill, type to `#22728A` and number to `#08794F`.

- Notes

  - A note renders in muted italics behind a dash at its sibling indent. The dash replaces an elbow so a note never reads as a step.

  - Consecutive note siblings group into one block, and each note stays its own line.

  - Notes have their own text size and line height. They stay visually subordinate to action lines and visible by default.

- Editor surface

  - The `ProcessOutlineNodeView` edits the same renderer through `renderLine` and `renderEmpty` hooks with Enter, Tab, Shift+Tab, and range actions. All edits go through typed component actions and editor history.

## Agent Renderer

Under Agent renderer, markdown projection writes a `process-outline` fence using `serializeProcessOutline`. The live Example above projects to:

```process-outline
Run Mode
     -> Get Epoch-size Candidates From the Ranked Worker System
          -> Exclude locked, cooled-down, or unschedulable work
          -> Keep enough ready work to feed the worker pool
     -> Drain the Epoch With Workers
          -> Start workers through the kernel until the epoch drains
          -> Give each worker its own isolated worktree
          > workers produce tentative evidence
          > the epoch boundary makes the map authoritative again
     -> Complete the Epoch
          -> Run the full build
          -> Move every item to its authoritative lane
     -> Continue
          -> Repeat until the operator stops or reaches the run bound
```

- A bare `process-outline` fence identifies the notation. A heading outside the block supplies its title.

- Serialization emits bare roots, arrow steps, note markers, and trace markers with five spaces per depth. Parse notation into steps before using setSteps.

- Malformed props project an empty fence body rather than crashing.

## Theme

The `process-outline` entry in `THEME_TOKEN_REGISTRY` registers 52 tokens (21 colors, 24 lengths, and 7 numbers) in `components/process-outline.json`. The table highlights the core variables and their light and dark defaults in `semantic-light-blocks.css` and `semantic-dark-blocks.css`.

- Style rail

  - Theme controls expose text, rail, depth, loop, note, and chip colors together with spacing and size settings.

  - Length controls set indentation, gaps, line heights, text sizes, note spacing, and the **Elbow gap**. Strength controls set the note accent and the selection tint.

  - Backed by the `process-outline` entry in `THEME_TOKEN_REGISTRY` (theme-folders/index.ts) and the `process-outline` picker file in the Components section. Values save to `components/process-outline.json` in the active theme folder, which is the Global theme by default.

- Derived deep ink

  - Deep-step ink defaults to the main ink.

- Rail per mode

  - The light rail mixes ink into the panel colour, so the stroke stays opaque.

  - The dark rail is ink at 75% opacity over the dark panel.

| CSS variable | Default | Styles |
| --- | --- | --- |
| --docs-process-outline-ink | --docs-text | Step text |
| --docs-process-outline-title-fg | --docs-ink | Root title and phase lines |
| --docs-process-outline-deep-ink | the ink | Step text at depth three and deeper |
| --docs-process-outline-bg, -header-bg | --docs-panel | Panel and head strip fill |
| --docs-process-outline-border | --docs-rule | Panel frame |
| --docs-process-outline-rail | color-mix(in srgb, var(--docs-ink) 45%, var(--docs-panel)) light · color-mix(in srgb, var(--docs-ink) 75%, transparent) dark | Rails and elbows at every depth |
| --docs-process-outline-cycle-1..6 | --docs-cat-1, -3, -5, -4, -2, -6 | Note accent and selection tint only |
| --docs-process-outline-keyword-fg | #AF00DB light · #C586C0 dark | Loop keywords, the VS Code control colour, at keyword-weight 500 |
| --docs-process-outline-note-fg | var(--docs-muted) | Note text |
| --docs-process-outline-note-bullet | var(--docs-muted) | The // note marker |
| --docs-process-outline-code-bg | --docs-chip-bg | Chip fill |
| --docs-process-outline-indent | 28px | Horizontal inset per nesting level |
| --docs-process-outline-row-gap | 4px | Vertical gap between sibling rows |
| --docs-process-outline-branch-gap | 16px | Gap between phases that have substeps |
| --docs-process-outline-root-gap | 12px | Gap between root panels |
| --docs-process-outline-arrow-gap | 4px | Gap between the elbow tick and the step text |
| --docs-process-outline-line-height | 24px | Step line height, the elbow meets half of it |
| --docs-process-outline-text-size | 13.5px | Step text size |
| --docs-process-outline-root-text-size | 13.5px | Root title text size |
| --docs-process-outline-branch-weight | 700 (var(--ds-font-weight-bold)) | Phase line weight |
| --docs-process-outline-step-weight | 400 | Nested step weight |
| --docs-process-outline-note-text-size | 13.5px | Note text size |
| --docs-process-outline-note-line-height | 21px | Note line height |
| --docs-process-outline-stroke | 1.5px | Rail and elbow stroke width |

## Agent Adapter

Process Outline uses the default agent adapter and has no component-specific agent.

- The five typed actions ride `componentAction` ops in the seven-op doc vocabulary (packages/docs-model/src/doc-ops.ts).

- A `componentAction` names the registry key (`"process-outline.setSteps"`), resolves the action, validates parameters, and runs `apply()` against the target block.

- Typed actions return props patches through updateBlock. This preserves the block ID and the normal inverse operation.

- Structural operations insert, update, delete, or move the block. splitBlock and mergeBlocks do not apply because this block carries no delta text.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule | What It Checks |
| --- | --- |
| `process-outline.depth-cap` (Rules · Gate) | Keep Process Outline nesting within 4 levels below the root. |
| `process-outline.empty-step` (Rules · Gate) | Keep every Process Outline step and note non-empty. |
| `process-outline.notation-prefix` (Rules · Gate) | Write plain step text without leading arrows (->, =>, >) or manual numbering (1., 2.). |
| `process-outline.phase-title-case` (Rules · Gate) | Use Title Case for Process Outline root and phase labels. |
| `process-outline.single-parent` (Rules · Gate) | Keep one named root step with at least one action child in every completed outline. |
| `process-outline.step-length` (Rules · Advise) | Keep each Process Outline step to 22 words or fewer. |
| `judge.process-outline-quality` (Judge · Advise) | Write ordered concrete actor-and-action steps instead of vague abstract nouns or static taxonomies. |

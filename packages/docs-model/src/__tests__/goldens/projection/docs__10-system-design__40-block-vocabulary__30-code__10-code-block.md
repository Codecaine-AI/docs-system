The code component owns a single block type, `code`: the language-tagged block for real, annotated source listings in the Block vocabulary. The source lives in the block's delta text. The language tag and structured line annotations live in `props`.

When creating or revising a worked component example, show the relevant state shape with a concrete instance, the real operation signature, and its returned shape beside example data. Use one consistent scenario across all three. Verify fields and return semantics against source; identify whether the result is a props patch, full state, or response envelope. For void, primitive, or event results, document the actual result or payload instead of inventing an object. Descriptions should add non-obvious information.

In the documentation doctrine the type is the source-evidence surface. state-shape blocks carry state examples, and code blocks carry the evidence: annotated listings of the defining source.

## Write a Listing

A listing is evidence. A reader checks each line against the source file and each note against the lines it covers, so a listing passes both checks only when it follows these five rules.

1. Copy each line verbatim.

  - Keep the source's whitespace, names, comments and line breaks. Never reflow, shorten or retype a line, even a long or minified one.

  - Name the file and its line numbers in the sentence before the block, such as "lines 10 to 27 of `briefs.ts`".

2. Show only the lines that prove the page's point.

  - Cut each whole function, handler or branch that no note and no sentence on the page uses. Never cut inside a statement, and keep the opening and closing lines of each construct you show.

  - Mark each cut with one comment line in the listing's language at the place of the cut, such as `// ... 64 lines: issuePath and schemaIssues`.

    - Two parts of a file must never touch without a cut marker.

    - A format with no comment syntax, such as JSON, has no cut marker. Show each part you need as its own code block.

  - A line wider than about 95 columns wraps in the panel, so cut each long line the point does not need, such as a doc comment that no note discusses.

  - Keep a long line verbatim when the point needs it.

3. Give each note a fact that its lines do not show.

  - State a reason, a constraint, a consequence, or what a caller must do. Never retell the covered lines or repeat their comments.

  - Test each note. If a reader gets the same fact from the covered lines alone, rewrite the note or delete it.

  - Take each reason from the source files, such as a comment, a caller or a test. Never guess a reason, and write always, never or only when a line proves it.

    - Count the cases in the source before you write a number, most or every. Read every throw and return of a function before you say how it fails.

  - For `if (!root) throw new Error(...)`, the note "Throws when the root is missing" retells the line. The note "Every tree reader calls this first, so a broken root pointer fails here and not inside a render" adds the consequence.

4. Make each range cover exactly the lines its note discusses.

  - A note about one statement covers only that statement's lines. Leave out blank lines and comment lines unless the note discusses them.

  - A note about a whole function covers it from its signature to its closing brace. If a note names a line, such as the return, put that line in the range.

  - Give the note a short label that names the job of its lines. A label such as "Merge" goes on the line that merges.

  - Count lines from 1 in the listing as written, cut markers included. Check every range again after you edit the listing.

5. Set `language` to the file's language, such as `typescript`, `toml` or `json`, so the header label and the token colors match the file.

## Example

A live instance of the type, a small annotated listing:

```typescript
export function requireRoot(doc: DocDocument): DocBlock {
  const root = doc.blocks[doc.root];
  if (!root) {
    throw new Error(`missing root block: ${doc.root}`);
  }
  return root;
}
```
> **L3-5 (Guard):** Rejects a document whose root pointer names no block — the tree invariant every reader assumes.
> **L6:** Callers get the resolved root shell, never the raw id.

## State Schema

**CodeState** — packages/docs-model/src/components/code/state.ts#CodeState

```
language?: string  # Fence tag for highlighting and the header label, e.g. "json", "ts".
annotations?: CodeAnnotation[]  # Line annotations, each keyed by its exact lines string.
  lines: string  # 1-indexed range string, such as "4", "4-9", or "1,4-6", and the entry's identity key.
  label?: string  # Short heading on the note.
  note: string  # The annotation body.
```

```json
{
  "language": "typescript",
  "annotations": [
    {
      "lines": "3-5",
      "label": "Guard",
      "note": "Rejects a document whose root pointer names no block."
    }
  ]
}
```

The type declares `carriesText: true` in packages/docs-model/src/components/code/state.ts: the delta text is the source payload itself, not prose. The editor schema sets `marks: ""` on the node (packages/docs-viewer/src/components/code/editor-nodes.ts), so the spans are plain inserts with no bold, link, or reference marks inside code. Everything else is props, defined by two closed TypeBox schemas:

```typescript
export const CodeAnnotationSchema = Type.Object(
  { lines: Type.String(), label: Type.Optional(Type.String()), note: Type.String() },
  { additionalProperties: false },
);

export const CodeState = Type.Object(
  { language: Type.Optional(Type.String()), annotations: Type.Optional(Type.Array(CodeAnnotationSchema)) },
  { additionalProperties: false },
);

export const codeState: BlockStateDefinition = { schema: CodeState, carriesText: true };
```
> **L1-4 (Annotation shape):** lines and note are required strings, label optional. Closed object: an unknown key is a validation refusal, not a pass-through.
> **L6-9 (Block props):** Both props are optional, so a bare code block is valid. Every write revalidates the array items against the annotation shape.
> **L11 (Text carrier):** carriesText: true makes this the one non-prose text carrier in the vocabulary.

### Line Ranges

- `lines` is a 1-indexed range string: "4" covers one line, "4-9" a span, "1,4-6" a comma list.

- The exact string is the annotation's identity key.

  - Both typed actions and the pairing engine key on it, and two annotations can never share a key. `setAnnotation` replaces in place.

- `expandLineRange` in packages/docs-viewer/src/components/code/annotations.ts expands a key into the covered line set.

  - Parts clamp to the text's line count, and unparseable parts contribute nothing, so bad input never crashes a render.

### Tolerant Reads

- Two tolerant readers, one per package.

  - `readCodeAnnotations` (packages/docs-model/src/components/code/state.ts) feeds the typed actions.

  - `parseCodeAnnotations` (packages/docs-viewer/src/components/code/annotations.ts) feeds every doc surface, so edit and read mode can never disagree about which entries are renderable.

- Both skip entries missing a non-empty `lines` or `note` string instead of failing.

  - `parseCodeAnnotations` returns null when nothing renderable remains, so a surface branches on "has annotations at all" with one check.

## Typed Actions

The component registers exactly two typed actions, both built with `defineComponentAction` against block type `code`. Annotations edit only through them. The source text stays on generic text ops, and no typed action touches the delta.

- `code.setAnnotation`

  - Upserts keyed by the exact `lines` string: replaces in place when the key exists, appends otherwise.

  - A `label` omitted from params stays omitted in the stored entry.

- `code.removeAnnotation`

  - Refuses a key that does not exist. The failure reports issue path `$.params.lines` instead of silently no-opping.

**code annotation actions**

```
[action] code.setAnnotation(lines: string, note: string, label?: string) -> CodePatch  # Upsert a line annotation keyed by its exact "lines" string (e.g. "4-9").
  Returns CodePatch:
    annotations?: CodeAnnotation[]  # Line annotations, each keyed by its exact lines string.
      lines: string  # 1-indexed range string, such as "4", "4-9", or "1,4-6", and the entry's identity key.
      label?: string  # Short heading on the note.
      note: string  # The annotation body.
[action] code.removeAnnotation(lines: string) -> CodePatch  # Remove the annotation whose "lines" key matches exactly.
  Returns CodePatch:
    annotations?: CodeAnnotation[]  # Line annotations, each keyed by its exact lines string.
      lines: string  # 1-indexed range string, such as "4", "4-9", or "1,4-6", and the entry's identity key.
      label?: string  # Short heading on the note.
      note: string  # The annotation body.
```

The upsert body in full:

```typescript
apply(block, { lines, note, label }) {
  const annotation: CodeAnnotation = { lines, note };
  if (label !== undefined) annotation.label = label;
  const annotations = readCodeAnnotations(block);
  const index = annotations.findIndex((candidate) => candidate.lines === lines);
  const next = [...annotations];
  if (index === -1) next.push(annotation);
  else next[index] = annotation;
  return { ok: true, props: { annotations: next } };
}
```
> **L4 (Tolerant read):** Malformed stored entries drop before the upsert — one bad entry never wedges the block.
> **L5-8 (Exact-key upsert):** The lines string is the identity: replace when it exists, append when it does not.
> **L9 (Props patch):** A shallow-merge patch replacing the whole annotations array; executing it is the adapter's job.

## Doc Renderer

Three surfaces share one shell: the plain read surface, the annotated read surface, and the edit surface. The shared shell supplies the header row, sticky gutter, zebra striping, and notes aside, so the three surfaces look identical.

### Shared Shell

- Header row.

  - A quiet uppercase language label sits left and a ghost copy button sits right, with no pill and no background.

  - The copy button appears on block hover or focus and copies the surface's exact displayed source.

- Gutter.

  - A sticky 40px column, the default of `--docs-code-gutter-width`, stays put under horizontal scroll. Numbers render at 55% strength at rest.

  - Its background must be opaque (it is sticky) but defaults to a mix matching the block background, so no band is perceptible.

- Zebra.

  - One absolute layer sits behind the code column. Its gradient period is two 21px lines, aligned to line 1 by construction.

- Notes.

  - The notes sit in a 280px column inside the dark panel when the block is at least 760px wide and its widest line fits beside them. Otherwise each note sits in its own row under the last line it explains.

  - Each note shows a head row with the L# line chip and the bold title, then its text below in the panel ink, 13px by default.

  - In the column, each note starts level with the first line it explains. In a row, the note sits on the lighter notes surface with an accent rule on its left edge.

  - Each note's title attribute names its lines.

- Design principle: one surface, one accent, interaction reveals the rest.

  - At rest, an annotated range shows only a bracket in the accent between the number and the code, with a cap on its first and last line. The tint appears when its pair is lit.

### The 21px Line

- `CODE_LINE_HEIGHT_PX = 21` is the default of the `--docs-code-line-height` token.

  - The zebra gradient period, the gutter row height, and every annotation overlay's top and height resolve from that one variable, so they cannot drift apart.

- The edit surface never wraps a line, and the read surface wraps a long line.

  - The edit surface forces `white-space: pre` on its content node. Wrapping would break every line-geometry computation.

  - The read surface wraps a long line under its own number. The wrapped text hangs 2 columns past the line's indent, and a wrap arrow marks the first wrapped row in the gutter.

### Line Width

The read surface wraps a line wider than the panel, and the edit surface scrolls it sideways. The `layout.code-line-width` warning flags such a line. PDF export wraps code too. Like every layout rule in Lints and Checks, the warning never blocks a save.

- **Visible columns**

  - At stock theme settings a top-level block shows 118 columns of 13px IBM Plex Mono, with or without notes. When the widest line does not fit beside the notes column, the notes move under their lines.

  - A code block nested under a paragraph shows 78 columns, and one inside a list item shows 75.

- **Measured widths**

  - The rule measures each line in px as the panel paints it, with tabs expanded to stops of 4, against the panel's code width in px. A line within 1px of the edge may scroll, and a finding on an approximate width says so.

  - Characters IBM Plex Mono lacks, such as CJK and emoji, are reported but never judged an overflow.

### Annotation Pairing

- The annotated read surface keeps a per-line grid, so every annotated line is a click and focus target.

  - Pairing runs on the shared LinkGroup engine, with one group per block, keyed by the annotation's `lines` string.

- Hovering or focusing a note or an annotated line lights the pair's full extent: background wash, a 3px pin rail from first through last covered line, pin-color bold numbers.

- Clicking (or Enter/Space) pins the pair so it survives hover-out, and Escape clears it.

- Overlapping annotations resolve each line to the earliest covering note.

  - `annotationLineRuns` and the read surface share the rule, so overlay geometry and click-to-pair can never disagree.

- The edit surface pairs from the notes side only.

  - Clicking a note sticky-toggles its pair and scrolls the range's first line into view. Clicks in the code just place the cursor.

### Editor Entry

- The slash menu lists **Code Block** (aliases `codeblock`, `code`, `````).

- The input rule is that the paragraph converts the moment the third backtick lands, with no trailing space and no typed language tag.

- The header label is the language picker.

  - Choosing a language writes the block's `language` attr, persisted to `props.language` on save.

  - "auto" clears it and falls back to detection, showing the sniffed language when one resolves.

### Highlighting and JSON Display

- Highlighting uses highlight.js core with a curated set of 13 registered grammars, never the all-languages bundle.

  - bash, css, diff, go, javascript, json, markdown, python, rust, sql, typescript, xml, and yaml, plus each grammar's aliases (ts, tsx, js, sh, yml, md, py…).

- One resolution serves the header label and the tokens.

  - The label is the declared language when a grammar or alias matches, else a JSON sniff, else escaped plain text with no label. The label can never disagree with tokenization.

- Token colors come from the host's `.hljs-*` rules, mapped to the `--syntax-*` theme vars for light and dark.

- JSON pretty-printing is display-only. The stored text is never mutated.

  - `prettyPrintIfJson` re-renders one-liner JSON as the nested 2-space form when the language is json/jsonc, or is undeclared and the text sniffs as JSON.

  - On the annotated surface it runs before line-splitting, so `lines` ranges address the pretty-printed form. Author JSON as pretty multi-line text so ranges are stable against the transform.

## Agent Renderer

On the agent surface the block renders as a fenced markdown block: the fence tag is `props.language` (a bare fence when unset), the body is the delta text as plain text. Annotations follow the fence, one blockquote line per entry:

```
> **L4-9 (Validation):** Rejects orphan children.
```

- The L-prefixed range is the annotation's `lines` key. The label rides in parentheses and drops cleanly when absent.

- Entries missing a `lines` or `note` string drop from the projection, the same tolerant read as the doc surfaces.

- Line numbers in `lines` are 1-indexed against the block text at the time you write them. Re-check them after editing the source.

- The house style for documenting a system is a state-shape carrying both the shape and an example instance, then an interaction-surface for the operations. Code blocks enter as source evidence: annotated listings of the defining source, not state examples.

## Theme

The theme file is `components/code.json` in the active theme folder. By default that folder is the Global theme at `~/.local/state/codecaine-docs/themes/global/`. A repo `themes/<id>/` folder is active only when the host serves no Global theme. Every value is one string for both modes or a `{ light, dark }` pair, validated against `THEME_TOKEN_REGISTRY` in packages/docs-workbench/web/src/theme/theme-folders/index.ts. The contract element is Theming.

| Key | CSS variable | Kind | Styles |
| --- | --- | --- | --- |
| bg | --docs-code-block-bg | color | Block background |
| border | --docs-code-block-border | color | Block frame border |
| string | --syntax-string | color | Syntax: string literals |
| number | --syntax-number | color | Syntax: numbers |
| boolean | --syntax-boolean | color | Syntax: booleans |
| null | --syntax-null | color | Syntax: null/nil tokens |
| key | --syntax-key | color | Syntax: object keys / attributes |
| languageFg | --docs-code-lang-fg | color | Language-picker affordance on block hover (edit surface) |
| annotationAccent | --docs-code-annotation-accent | color | Annotation accent: gutter bar, accent numbers, lit tint |
| gutterFg | --docs-code-gutter-fg | color | Gutter numbers and the copy button |
| gutterBg | --docs-code-gutter-bg | color | Sticky gutter background (defaults to a mix matching the block bg) |
| zebra | --docs-code-zebra | color | Even-line stripe color |
| rule | --docs-code-rule | color | Internal hairlines: header rule, code/notes divider, and note dividers at half opacity |
| ruleWidth | --docs-code-rule-width | length 0–4px | Hairline width (step 0.5, default 1px) |
| ruleOpacity | --docs-code-rule-opacity | number 0–1 | Hairline opacity (step 0.05, default 0.5) |
| zebraOpacity | --docs-code-zebra-opacity | number 0–1 | Zebra layer opacity (step 0.05, default 1) |

- The table's three knobs set the hairlines and the zebra layer.

  - Every internal hairline, including the header rule and the code/notes column divider, runs through the one rule token set.

- The `docs-system-classic` repo theme sets `ruleOpacity` 0.9 and `zebraOpacity` 1. Every other key falls through to the fixed fallbacks in packages/docs-viewer/src/components/code/classes.ts.

- The annotated read surface additionally rides the shared linked-panels tokens.

  - `--docs-zebra`, `--docs-link-bg`, and `--docs-link-pin` are registered once under the registry's `linking` entry, not per component.

- The registry also holds layout lengths, such as `lineHeight` at 21px and `gutterWidth` at 40px, and `CODE_METRICS` in `layout/metrics.ts` records their stock values.

## Agent Adapter

The family uses the default adapter: no agent of its own, and nothing forwards to an external authority. Both typed actions carry a local `apply`. The contract element is Agent adapter.

- An agent edit arrives as a `componentAction` op, one of the generic doc ops, alongside `insertBlock`, `updateBlock`, `deleteBlock`, `moveBlock`, `splitBlock`, and `mergeBlocks`.

- The op kernel (packages/docs-model/src/doc-ops.ts) resolves the action from the registry and validates its params. It runs `apply` against the target block, and runs the returned `{ annotations }` patch through the existing `updateBlock` path.

  - Merge semantics stay single-sourced, and the inverse comes back as the usual `updateBlock` inverse.

- `updateBlock` preserves the block id, so annotation and backlink targets survive every annotation edit.

## Lints and Checks

These block-specific checks run under Lints and Checks when an agent writes or checks this block.

**Block Lints and Checks**

| Rule ID | Engine | Policy | What It Checks |
| --- | --- | --- | --- |
| `code.annotation-note` | Rules | Gate | Give every code annotation a non-empty note explaining why those lines matter |
| `code.annotation-range` | Rules | Gate | Keep every code annotation range within the block's line count |
| `code.empty` | Rules | Gate | Keep every code block non-empty |
| `code.fenced-body` | Rules | Gate | Omit outer triple-backtick fences inside code block bodies except when language is markdown, md, |
| `code.language` | Rules | Gate | Set language on every code block |
| `code.length` | Rules | Advise | Keep code listings to 60 lines or fewer and mark omitted lines with a |
| `layout.code-line-width` | Rules | Advise | Keep code lines within 118 columns so lines do not wrap awkwardly in the |
| `judge.code-wrong-block` | Judge | Advise | Use file-tree for directory layouts, pseudocode for plain-word algorithms, and state-shape for JSON schema |

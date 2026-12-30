Authoring lints check writing, page structure, components, and layout through one shared docs-model engine. The corpus defines the rules, and tools display findings and enforce only the checks assigned to their stage. Judgment rules add model-answered checks inside the docs MCP service.

## Structure

Automated verification runs in five stages, from schema validation through the final completion gate.

```process-outline
Task-Scoped `docs_check` Verification Pipeline
     -> Schema Validation
          > Schema validation runs before linting on every save and read.
          -> Validate the document against TypeBox block schemas
          -> Reject unknown props, invalid references, or malformed block trees
     -> Deterministic Lints
          > A rule that throws becomes a non-blocking warning so every other check still runs.
          -> Run the registered rules through `lintDocument`
          -> When a rule throws an error
               -> Skip the throwing rule
               -> Record one non-blocking warning naming the error
     -> Judgment Rules (Conditional)
          > Conditional stage during task-scoped `docs_check` when Jev is enabled.
          -> Select touched blocks that match each rule
          -> Query Jev for calibrated probabilities on those blocks
          -> When Jev is disabled or unavailable
               -> Skip model judgment
               -> Report judgment unavailable without blocking
     -> Baseline Diff
          -> Compare deterministic findings against the session or task baseline
          -> Mark matching semantic evidence as existing, respecting duplicate counts
          -> Drop judged findings already present on the same baseline block
     -> `docs_check` Gate
          -> Check Canvas and Sequence sidecars for unreadable or blocking findings
          -> When blocking errors, touched-board failures, or `style_gate` entries remain
               -> Return `ok` as `false` with every open finding
          -> When every required check passes
               -> Return `ok` as `true`
```

Rule ownership follows the artifact being checked, keeping each rule beside its tests and source standard.

- **Shared Engine**

  - lint/index.ts exports `lintDocument` and `lintRules`, while lint/engine.ts collects findings, diffs baselines, and formats reports.

  - A rule that throws is skipped with one non-blocking warning so one broken check never fails a save, an audit, or `docs_check`.

- **Writing and Structure Rules**

  - writing/rules.ts enforces the prose rules documented in Writing Lints and Checks and summarized in the `docs_begin` authoring guide. Checks run over authored prose and metadata, excluding code, references, paths, signatures, and diagrams.

  - page-structure/rules.ts and `packages/docs-style` enforce the page-structure and STE prose-style rules documented in Writing Lints and Checks and summarized in the `docs_begin` authoring guide.

- **Layout and Component Rules**

  - layout/rules.ts measures text against stock widths in layout/metrics.ts through `@codecaine-ai/text-measure`, using HarfBuzz when loaded as Text Measurement explains.

  - Component rules live with their components, block guidance stays in Block Vocabulary, and Canvas and Sequence own their embedded formats.

- **Judgment Engine**

  - Model-judged style rules live in lint-feedback.ts and call Jev through `jev-engine.ts` beside it.

  - docs-model holds deterministic rules only, so its lint engine never calls a network service.

## The Rule

Every registered rule declares a stable ID, a corpus docsPath, a severity, enforcement phases, applicability, exclusions, and a repair suggestion. Enforcement tightens from draft edits to completion gates while keeping baselines fair.

- **Draft Checks**

  - Draft reports display findings while an author builds incomplete content, and no current rule blocks direct UI saves or blank page creation.

  - Full Docs Writer writes and Docs Lab proposal acceptance enforce newly introduced required findings rather than gating every disk write.

- **Completion and Baselines**

  - In the lint engine, a finding blocks completion only when it is introduced, has error severity, and enforces the `complete` phase.

  - With a baseline, matching semantic evidence counts as existing across block ID changes and duplicate counts, while untouched documents run an absolute audit.

  - Docs Writer keeps a session-local baseline from its first valid write, and the docs MCP keeps one per page until the task expires.

- **Docs MCP Style Gate**

  - `docs_check` with `task_id` fails when the task introduced a gated warning in `STYLE_RULE_POLICY` or a gated judgment finding at 0.85 or higher.

  - Write results list up to 5 `style_findings` on introduced or touched blocks and report `style_gate_open` for open gated violations.

  - Unlisted warnings, `writing.sentence-length`, and `writing.filler` stay advisory and never enter `style_gate`.

- **Automatic Title Cleanup**

  - Every document save strips an opening H1 that repeats the display title before linting and persistence, keeping its children in the same undo patch.

  - Distinct opening H1s and later H1s remain unchanged, and cleanup never demotes heading levels.

- **Required Repairs and Editorial Review**

  - Agents repair every blocking finding within the task and re-run `docs_check`, or report any remaining finding without claiming a pass.

  - Warnings ask the author to inspect a passage, and human judgment still governs clarity, document purpose, and most style rules.

## Current Checks

Each table lists every registered rule in source order with its severity and enforcement gate. Exact applicability and exclusions live in the rule definitions.

### Page Structure Rules

Fifteen rules in `page-structure/rules.ts` check openings, headings, images, lists, and callouts. Multiple H1 sections are allowed in the body.

**Page structure lint rules**

| Rule ID | Checks | Severity | Gate |
| --- | --- | --- | --- |
| structure.opening-paragraph | Requires a nonempty opening paragraph after an optional initial H1 (audit W4) | Warning | `docs_check` |
| structure.title-heading | Rejects an opening H1 repeating the display title, auto-stripped on save | Error | Complete phase |
| structure.heading-order | Flags skipped heading levels | Warning | `docs_check` |
| structure.image-alt | Requires nonempty alt text on standalone images and image-grid entries (audit W2) | Warning | `docs_check` |
| structure.deep-list | Flags list nesting deeper than three list items | Warning | `docs_check` |
| structure.opening-length | Flags an opening over 4 sentences and over 60 words | Warning | `docs_check` |
| structure.list-length | Flags over six consecutive sibling list items or Process Outline steps, skipping checklists and notes | Warning | `docs_check` |
| structure.list-item-sentences | Allows 3 short sentences per numbered step and 2 per other item | Warning | `docs_check` |
| structure.heading-title-case | Applies Title Case to new or edited headings on save | Automatic | Save |
| structure.label-colon-opener | Flags short label-colon openers or short lead-ins ending in a colon | Warning | `docs_check` |
| structure.lone-label-parent | Flags a lone label bullet over sub-items or label groups with no lead paragraph | Warning | Advisory |
| structure.split-ordered-list | Flags a block sitting between two numbered list items under one parent | Warning | `docs_check` |
| structure.callout-focus | Checks redundant titles and body limits. Warnings and risks allow 4 sentences and 40 words. Other tones allow 2 sentences. | Warning | `docs_check` |
| structure.sequence-bullets | Flags a bullet run whose later item opens with an order word such as Then or Next | Warning | `docs_check` |
| structure.split-bullet-list | Flags a code block or callout sitting between two sibling bullets under one parent | Warning | `docs_check` |

### Writing Style Rules

The 8 rules in `writing/rules.ts` check punctuation, code marks, emphasis, paragraph density, filler phrases and sentence length.

**Writing style lint rules**

| Rule ID | Checks | Severity | Gate |
| --- | --- | --- | --- |
| writing.no-em-dash | Rejects em dashes in authored prose and descriptive metadata | Error | Complete phase |
| writing.filler | Flags `in order to`, `due to the fact that`, `it is important to note that`, and `as mentioned above` | Warning | Advisory |
| writing.dense-paragraph | Flags paragraphs over 120 prose words | Warning | `docs_check` |
| writing.semicolon | Flags semicolons in authored prose outside code spans, URLs, and HTML entities | Warning | `docs_check` |
| writing.sentence-length | Flags prose sentences over 30 words and reports word counts | Warning | Advisory |
| writing.literal-backticks | Rejects backtick pairs in plain text spans of paragraphs, headings, list items, and callouts | Error | Complete phase |
| writing.mixed-literal-marks | Flags sentences mixing an inline code span with a quoted literal of three words or fewer | Warning | `docs_check` |
| writing.mixed-condition-bold | Flags a mix of bold and plain conditions in bullets below a table | Warning | Advisory |

### Cross-Block Asset Rules and Block Vocabulary Lints

Cross-block asset rules run on every media or sidecar block. Block-specific lints and Judge checks live on each block's own page under Block Vocabulary.

**Cross-block asset lint rules**

| Rule ID | Checks | Severity | Gate |
| --- | --- | --- | --- |
| bundle-relative-src | Rejects bare `assets/...` paths on canvas, sequence, image, video, and app-embed poster props | Error | Complete phase |
| media.asset-missing | Checks that every local `./assets/...` media or poster file exists inside the bundle | Warning | `docs_check` |

### Canvas and Chart Render Checks

Canvas and chart blocks also render to a PNG that `judge.diagram-readable` reads. RenderRegistry renders each one under a 2 s budget and fails open, and the write reply holds the PNG. The table routes each block type through its checks.

**Routing for canvas and chart**

| Step | canvas | chart |
| --- | --- | --- |
| Rules | Canvas board checks from the canvas package | chart.cap, chart.min, chart.text, chart.unique-id, chart.focal, chart.dates and chart.threshold |
| Render | Static SVG, then a resvg PNG | Own SVG at 720 units, then a resvg PNG |
| Judge check | `judge.diagram-readable` | `judge.diagram-readable` |
| Judge reads it | When the agent moves to another block or calls docs_check | In the write |

Version 2 of `judge.diagram-readable` added chart PNG cases to its eval set. A canvas waits for the Judge because an agent builds a board over many calls. A chart is whole after one write, so the Judge reads it at once.

### Layout Rules

Three rules in `layout/rules.ts` measure rendered text at stock theme settings in bundled Inter and IBM Plex Mono. Findings within 1px warn of possible overflow, and uncovered characters never count as overflows.

**Layout lint rules**

| Rule ID | Checks | Severity | Gate |
| --- | --- | --- | --- |
| layout.code-line-width | Flags code lines wider than 118 columns at stock settings, or narrower lanes inside nested blocks | Warning | Advisory |
| layout.table-fit | Flags tables exceeding 1,100px on screen or equal column shares in 688px PDF export | Warning | Advisory |
| layout.stack-detail-fit | Flags stack leaf details wrapping past 60ch or their container width in two-column layouts | Warning | Advisory |

### Judgment Rules

Four rules in `lint-feedback.ts` ask Jev, the TypeSafe System One model, calibrated questions about touched blocks. Write results report findings at each rule's report threshold, and `docs_check` blocks on introduced findings at 0.85 or higher.

**Judgment style rules**

| Rule ID | Checks | Severity | Gate |
| --- | --- | --- | --- |
| judgment.packed-bullet | Classifies leaf bullets for unrelated points, dense paragraphs, or bare labels (report at 0.6) | Warning | `docs_check` at 0.85+ |
| judgment.flat-hierarchy | Checks runs of 3 or more flat bullets that need grouping (report at 0.7) | Warning | `docs_check` at 0.85+ |
| judgment.join-test | Checks whether a lead paragraph and its following list fail to read as prose (report at 0.5) | Warning | `docs_check` at 0.85+ |
| judgment.callout-message | Checks whether a callout carries one message matching its printed label (report at 0.6) | Warning | `docs_check` at 0.85+ |

A missing `TYPESAFE_API_KEY`, a 4-second timeout, an HTTP error, or `CODECAINE_DOCS_JUDGMENT=off` disables judgment on every call. Writes then return deterministic findings only, and `docs_check` sets `judgment.available` to false with a reason without blocking.

## Why

Shared rules let CLI checks, editor surfaces, and agent tools report identical evidence and repair guidance from one source of truth. Baseline diffing forces each task to fix its own introduced violations without inheriting legacy debt on touched pages.

Filler, sentence length, and layout checks stay advisory. A phrase match, a word count, or a custom theme never overrules a verbatim quotation, a precise term, or a valid source listing.

## In This Section

Two sub-documents cover prose style enforcement and the engineering guide for writing new lints and checks.

- Style Enforcement defines the STE writing-style checks, rewrite guardrails, and exemption rules across the corpus.

- Writing Lints and Checks records Rules-first design patterns, eval thresholds, and the playbook for adding new block checks.

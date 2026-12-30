This page documents every writing, page-structure, and prose-style rule enforced across Docs System pages. It also defines how to design, test, and register deterministic Rules checks, Decisions Judge checks, and block micro-cards. Every new block family follows these standards so checks stay fast and accurate.

## Writing and Structure Rules

The lint engine in `docs-model` and the STE rules in `docs-style` check every page against the rules below. See Style Enforcement for the tiered enforcement pipeline and rewrite guardrails.

### Model Writing and Structure Rules

**Model Writing and Page-Structure Rules (docs-model)**

| Rule ID | What It Flags (Mode) | Fix |
| --- | --- | --- |
| `writing.no-em-dash` | Em dash in prose or metadata (Error) | Replace with a period or comma, or rewrite |
| `writing.filler` | Filler words and hedges in prose (Advisory, STE gate) | Delete filler and state the fact directly |
| `writing.dense-paragraph` | Paragraph over 120 prose words (Advisory, STE gate) | Split by topic or move facts into a short list |
| `writing.semicolon` | Semicolon in prose or metadata (Gate) | Split into two sentences or move into a sub-bullet |
| `writing.sentence-length` | Prose sentence over 30 words (Advisory, STE gate) | Split at a second thought into shorter sentences |
| `writing.literal-backticks` | Raw backticks in plain delta text (Error) | Use docs_write_text or code-attributed spans |
| `writing.mixed-literal-marks` | Code span mixed with quoted literal (Gate) | Mark both literals as inline code |
| `writing.mixed-condition-bold` | Inconsistent bold text in If conditions below a table (Advisory) | Use the same emphasis for each condition. Keep its action beside it. |
| `structure.opening-paragraph` | Missing nonempty opening paragraph (Gate) | Open the body with a paragraph explaining the page |
| `structure.title-heading` | Opening H1 repeating the page title (Error, auto-cleaned) | Remove the repeated opening H1 (saves clean it) |
| `structure.heading-order` | Skipped heading level such as H2 to H4 (Gate) | Use the next heading level in order |
| `structure.image-alt` | Image or image-grid item without alt text (Gate) | Add factual alt text describing the image |
| `structure.deep-list` | Lists nested over 3 levels deep (Gate) | Flatten the list or move a branch to a section |
| `structure.opening-length` | Opening over 4 sentences and over 60 words (Gate) | Keep the key fact in the opening. Move the rest to the body. |
| `structure.list-length` | Sibling list items or steps over 6 items (Gate) | Split into groups or rank to about 5 items |
| `structure.list-item-sentences` | Numbered step over 3 short sentences or other item over 2 sentences (Gate) | Use up to 3 short sentences per numbered step for the action, check and stop condition. Limit other items to 2 sentences. Move separate ideas to sibling items. |
| `structure.heading-title-case` | New or edited heading (Automatic) | Save to apply Title Case |
| `structure.label-colon-opener` | Short label-and-colon opener or lead-in (Gate) | Write a full sentence |
| `structure.lone-label-parent` | Single label parent or leadless label groups (Advisory) | Promote items directly or use H3 headings |
| `structure.split-ordered-list` | Block interrupting a numbered list (Gate) | Nest the block inside the step above it |
| `structure.callout-focus` | Callout over its limit or redundant title (Gate) | Limit warnings and risks to 4 sentences and 40 words. Allow 2 sentences for other tones. Count bullets. |
| `structure.sequence-bullets` | Unordered bullets opening with order words (Gate) | Convert to a numbered list and drop order words |
| `structure.split-bullet-list` | Code or callout interrupting a bullet list (Gate) | Nest the block inside the bullet above it |
| `page.wall-of-text` | 3 or more consecutive paragraphs totaling over 120 words, ignoring link-only paragraphs (Gate) | Break the run with a heading, list, table or diagram |
| `page.section-prose` | Section over 250 prose words (Gate) | Trim prose or move details into typed blocks |
| `page.total-prose` | Page over 800 visible words including lists and tables (Advisory) | Move supporting detail to a separate page. Link to it from the main page. |

### Prose-Style Rules

**STE Prose-Style Rules (docs-style)**

| Rule ID | Layer and Mode | What It Flags | Fix |
| --- | --- | --- | --- |
| `ste.sentence-length` | Structure / Gate | Instructions over 20 words or descriptions over 25 | Split at a second thought while keeping every fact |
| `ste.paragraph-length` | Structure / Gate | Paragraph over 4 sentences and over 60 words | Split by topic |
| `ste.verb-forms` | Structure / Advisory | Progressive or perfect verb tenses | Rewrite in plain present or past tense |
| `ste.passive-voice` | Structure / Advisory (Judge) | Passive voice with named actor or reader command | Name the actor in active voice or write a command |
| `ste.noun-cluster` | Vocabulary / Advisory | More than 3 nouns in a row | Break the cluster with a preposition such as of or for |
| `ste.dash-gloss` | Structure / Gate (Autofix) | Em dash after opening label or Applies to list | Delete the dash or start a separate sentence |
| `ste.replacement` | Vocabulary / Advisory (Autofix) | Deny-list jargon words | Replace with the plainer everyday word |
| `ste.filler` | Vocabulary / Gate with exceptions | Filler and hedges. `just`, `really`, `simply` and `actually` are advisory. | Remove filler. Name the actual items. Keep words that change the meaning. |
| `ste.modal-verbs` | Vocabulary / Advisory | Weak modals such as `should`, `may` and `might` | Use `must` for requirements and `can` for options. Keep `would` and `could` for planned behavior. |
| `ste.one-name` | Vocabulary / Advisory | Non-canonical term from the naming canon | Use the single canonical name in prose |
| `ste.one-topic` | Structure / Advisory (Judge) | Sentence joining two complete topics | Split into two sentences with one topic each |
| `ste.one-instruction` | Structure / Advisory (Judge) | Two separate actions in one sentence or step | Give each action its own step. Keep its check and stop with it. |
| `ste.condition-first` | Structure / Advisory (Judge) | Condition placed after the instruction it guards | Move the if, when, or before clause to the start |
| `ste.undefined-term` | Vocabulary / Advisory (Judge) | Internal term used without definition or link | Define the term briefly or link its owning page |
| `ste.broken-sentence` | Structure / Advisory | Period followed by a lowercase word | Repair the broken sentence by hand |

## Choose Rules Before Judge

Put mechanical invariants into pure deterministic code in docs-model. Reserve the Judge for semantic or visual defects backed by real pages.

**Check Engine Selection Matrix**

| Engine | What It Owns | Gate Policy | Design Rule |
| --- | --- | --- | --- |
| Deterministic Rules | Empty roots, bad paths, syntax, caps, duplicate keys | Gate on newly introduced findings | Write pure code in docs-model with zero API calls |
| Filesystem Asset Rules | Bundle-relative asset files and symlink confinement | Gate inside runWriteGate with baseline | Check disk inside the single TryTracker pass with baseline scoping |
| Text Decisions Judge | Semantic overlap, tautological notes, wrong block choice | Advise until held-out eval clears 0.85 | Reserve for semantic defects that code checks cannot catch cleanly |
| Visual PNG Judge | Rendered clipping, overlapping text, wrong arrows or branches | Advise with requiresImage true | Render PNG eval fixtures through resvg or headless Chromium |
| Locked Theme Rules | Per-block style overrides on locked visual blocks | Gate by blocking style overrides | Lock sequence to empty style so checks focus on system behavior |

## Architecture Invariants From Review Fixes

Every new check pack must uphold five core architecture invariants so gating stays reliable across legacy and new pages.

- **Single Gate Pass and Baseline Safety**

  - Merge core lints, CP4 rules, and disk asset checks before calling TryTracker.filterForWrite once. Separate calls wipe counters and break the 3-try stop rule.

  - Register new gated block rules in CP4_LINT_RULES, not error-severity lintDocument rules. Without a baseline, lintDocument blocks legacy pages.

  - Emit stable, position-independent semantic evidence keys with multiplicity. Baseline diffing then isolates legacy findings without waiving new ones.

- **Corpus Calibration and Drift Guards**

  - Survey real docs and knowledge-base blocks before choosing regexes or caps. Real samples catch edge cases like URLs in comments.

  - Trim upstream package guides with fail-loud exact substring replacements. Upstream wording drift then fails tests instead of shipping stale rules.

## Eval Sets and Threshold Discipline

Each JudgeCheck in packages/docs-server/src/judge/checks.ts must carry balanced eval splits and strict non-overlap with code rules.

- Build balanced tune and held-out splits with at least 4 positives and 4 negatives per split. Never duplicate cases across splits.

- Include boundary hard negatives that hold deterministic-rule findings. These cases prove the Judge does not overlap with code rules.

- Keep new Judge checks in advise mode with threshold 0.85, clearBelow 0.65, and minAgreement 0.85. Promote only after a held-out eval run confirms precision.

- Skip a Judge check when fewer than 5 real blocks exist. Small eval sets cannot calibrate thresholds safely.

- Render visual Judge fixtures through the real renderer with zero code findings. The PNG eval then measures visual defects alone.

## Workflow for Adding a New Block Family

Follow this sequence when adding a new block or diagram family (such as Chart Block or Canvas Diagram Families). It keeps routing, checks, docs, and agent cards in sync.

```process-outline
Add Checks for a New Block Family
     -> Survey Corpus and Register Shape
          -> The author surveys existing docs and knowledge-base pages to count real blocks and catalog recurring defects.
          -> The author adds the new block or diagram family to BLOCK_CHOICE_GROUPS in packages/docs-model/src/block-choice.ts.
          -> The author verifies block-choice coverage and updates affected projection goldens.
     -> Implement Deterministic Rules First
          -> The author writes pure Rules checks in docs-model with stable semantic evidence and zero false hits on repo docs.
          -> The author wires gated rules into CP4_LINT_RULES and GATED_CP4_RULE_IDS in docs-mcp.
          -> The author tests baseline isolation so untouched legacy blocks never block unrelated edits.
     -> Add Optional Judge and XML Card
          -> If 5 or more real blocks show defects code cannot catch, the author adds an advise JudgeCheck with balanced 8/8 eval splits.
          -> For visual checks, the author renders PNG fixtures through the production renderer with zero deterministic findings.
          -> The author adds an XML micro-card in authoring-guide.ts with full CORE_RULE_REGISTRY parity.
     -> Publish Block Lints and Check Gates
          -> The author runs bun scripts/sync-block-lint-docs.ts to publish the block's lint table onto its Block Vocabulary page.
          -> The author runs block-choice, corpus-contract, judge, and cp4-text-and-guidance test suites.
          -> A fresh agent tests block routing against sample page briefs using only the guidance output.
```

> **INFO** — CI tests block merges if any registered block type in ALL_COMPONENTS is missing from BLOCK_CHOICE_GROUPS. They also fail if any block lint is missing from its Block Vocabulary page.

## Chart Check Catalog

The chart family follows this workflow end to end. Its 7 Rules checks run in docs-model with zero API calls, and it reuses one visual Judge check on its PNG. Each row gives the check, its severity and an example problem from the real check.

**Chart checks**

| Check | Engine | Severity | Example problem |
| --- | --- | --- | --- |
| `chart.cap` | Rules | Error | data.categories has 9 items, and the bar cap is 8. |
| `chart.min` | Rules | Error | data.x has 3 items, and the line minimum is 4. |
| `chart.text` | Rules | Error | y.min is 10 on a bar chart, and bars always start at 0. |
| `chart.unique-id` | Rules | Error | data.categories[5] repeats W6, which data.categories[4] already uses. |
| `chart.focal` | Rules | Error | focal "W7" is not a category in data. A bar with 1 series highlights a category. |
| `chart.dates` | Rules | Error | data.tasks[2].end (2026-03-01) is before data.tasks[2].start (2026-03-10). |
| `chart.threshold` | Rules | Warning | data.items[1] (i2) sits on x 0.5, so its quadrant is unclear. |
| `judge.diagram-readable` | Judge | Advise | Rendered diagram or chart has overlapping, clipped, or unreadable labels. |

Chart added no Judge check of its own. `judge.diagram-readable` went to version 2 with balanced chart PNG cases, so every stored canvas verdict of version 1 is discarded.

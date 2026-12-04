This guide defines how to design, test, and register deterministic Rules checks, Decisions Judge checks, and block micro-cards in Docs System. Every new block family (including Chart Block and Canvas Diagram Families) follows these standards so checks stay fast, accurate, and vertically organized.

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
          -> The author syncs the shape table on 20-structure and updates its projection golden.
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

> **INFO** — CI tests block merges if any registered block type in ALL_COMPONENTS is missing from BLOCK_CHOICE_GROUPS. They also fail if any non-narrative block is missing from 20-structure or any block lint is missing from its Block Vocabulary page.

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

# Compare Docs writers

Use the [review queue](../review/README.md) to identify
writing preferences. Test those preferences here on full pages.

## Subject under test

A writer turns a source into a full Docs page for a named reader. The writer
chooses the blocks. Change one thing at a time, such as the model or guide.

[run.ts](run.ts) exports the prompts and reads final pages.
[checks.ts](checks.ts) tests the structure of those pages offline.
[boards.ts](boards.ts) checks records and state changes on a Canvas board.
[paths.ts](paths.ts) checks ownership, reporting lines and routes on a board.
A reader answers a practical question about each rendered page.
A reviewer checks the answer against the source. Keep those results separate.

## Evidence

Use the final `doc` from `docs_read`. The evaluator follows `children` in
order within each parent. It reads block types, rich text spans and typed
props. It checks exact source literals, such as commands and button names.
It reports two kinds of observations. A source match checks supplied values
or relationships in a supported block. A layout match checks an arrangement,
such as a note attached to a line. Each match records the block IDs.
A missing pattern fails that check. A malformed export stops the run.

A canvas block holds only a link to its board. The board is a separate
file, the Canvas sidecar. A Canvas check reads the sidecar from `boards`
in the export. A canvas block with no sidecar in the export fails its
checks. An invalid sidecar, or one filed under another block, stops the run.

A matching label cannot establish that the writer explained its meaning.
For example, readers must distinguish a saved value from the active one.
The runner checks the exact active field label in visible text or table cells.
A generic heading after a confirmation cannot pass this check.

## Cases

[sources.json](sources.json) holds fictional development tasks. Each has a unique
`id`, a `title`, a `reader`, a `source`, a `question` and three reference
`answers`. Writers receive the reader’s job and the source. Keep the layout
open unless it is a real constraint of that job.

The [transfer tasks](reader-sources.json) test the same needs on new
subjects. Keep them out of routine tuning. Use `--transfer` to select them
as a separate set. All five require a reader for every judgment. Follow the
[reader protocol](reader-review.md) to prepare the linked destination, viewport
and access conditions before the run. Run both versions under the same conditions.

Give writers only their own `input` from `packets`. Never give a writer
[checks.ts](checks.ts), the `review` output or a score. They hold the
expected board, the reference answers and the reader question. The source hash covers
that exact UTF-8 string, including its title and audience. Give readers
only the rendered page and its entry from `questions`. Reserve `review`
for grading after each reader records an answer.

The [guidance test](guidance.test.ts) checks the instructions, opening guide,
cards and references for a complete source, question or answer key.
It catches copied material. To detect a rule that fits only one example,
test the same reader need on another subject and change the layout.

## Baselines

| Measure | Evidence | Pass condition |
| --- | --- | --- |
| Complete run | Selected exports | Each selected ID has a valid, nonempty page with its original title and input hash. |
| Source match | Saved blocks and boards | The supported representation preserves the checked values or relationships. |
| Layout match | Saved blocks | A block and its neighbors have the structure under test. |
| Task success | Blind reader response | Score each of the three answers separately. Allow equivalent wording. Require all facts in that answer and no contradiction. |

Keep the accepted version as the control. Record unsupported claims,
missing facts and any exposure of private information separately.
The trail check looks for two adjacent bullets with two direct bullet
children each. The recorder check accepts two adjacent, nonempty, unordered
bullets inside one callout before any heading. They can also be the first
two siblings immediately after the callout. A checkbox cannot count as a
bullet. Readers check which details support each outcome and whether
the warning explains both consequences. The quilt and framing tasks also have
reader questions only. For framing, check what the clerk does on each
path and where both paths resume the same work.

### Navigation, alerts and machine output

These preferences apply only to their own cases. Record reader observations
separately from the three reference answers.

| Case | Structural check | Human review |
| --- | --- | --- |
| Honey Refill Counter | Reader only. | Ask the reader to point to the calculation. Do headings lead there by task? Does the rule precede the worked example? Does the page define tare near its first use? |
| Butterfly House Exit | A titled callout holds the rule in its body or in one child paragraph or bullet. | Does the title identify the risk or action? Does the bullet give the full rule for leaving? |
| Rain Gauge Report | The original display stays intact. A note marks line 2. | Does the note explain why the dashes mean a missing reading? |
| Archive Intake Log | The original receipt stays intact. One note covers exactly lines 3 to 5. | Can the reader copy the receipt and separate the bins to hold from the bins to release? |

The output and its annotation earn separate results. The viewer resolves
equivalent ranges such as `3-5` and `3,4,5`. An earlier note that owns part
of that range prevents the later note from covering the whole group.

### Instructions, a setting change and a program

| Case | Structural check | Human review |
| --- | --- | --- |
| Printing a Passport Photo | Reader only. | Can the reader explain what the crop frame shows, adjust the photo and identify both conditions for pressing Print photo? |
| Gallery Slide Timing | One code block shows the unchanged `[lobby]` header and only the removal of `seconds=8` and addition of `seconds=12`, in order. File and hunk headers are optional. | Can the volunteer find the right file and leave the cafe timing alone? Check for conflicting instructions elsewhere. |
| Counting Shuttle Vans | One code block keeps all four statements in order. A nonempty comment must follow the Set or Math.ceil statement on its line or appear directly above it. | Does the comment explain why the step matters? Can the reader explain both calculations and predict the result? |

The program check accepts `//` and single-line `/* ... */` comments.
It compares statement text and ignores outer whitespace and blank lines.
A blank line separates a comment from the next statement.
The evaluator never executes writer code. Readers judge comment accuracy and usefulness.

### Paired examples, a capacity warning and a lookup exception

| Case | Structural check | Human review |
| --- | --- | --- |
| Aquarium Readings | Keep requests and replies in matching order, or pair them by case. | Do the headings identify each group? Can the reader match each tank to its temperature and unit? |
| Bridge Lift Requests | Preserve both replies to the repeated request, including the refusal and wait time. | Can the developer identify the failed request, wait, retry once and stop if it fails again? |
| Filling the Lemonade Dispenser | The number 24 and unit L appear together in visible text or a table cell. | Does the page make the maximum clear? Can the reader find the spill risk and where to keep the excess? |
| Instrument Loan Periods | Reader only. | Ask the reader to point to both cello periods. Does the writer keep the summer exception with the usual value? Can the reader tell which instruments it affects? |

Each request must have exactly its source replies, in order. Keep pairs
together or use matching order across two groups. A repeated request can
appear once with both replies. A group can use one block or several.
Blank lines can separate examples. Keep the lines inside an example intact.
The check ignores heading wording and code blocks with no matching example.
The amount check allows a space between the number and unit.
Readers check the meaning and any conflicting claims.

### Ordered steps and file lookup

| Case | Structural check | Human review |
| --- | --- | --- |
| Starting the Cider Press Simulator | Three adjacent nonempty ordered list items share a parent. Checkboxes do not count. | Can the guide follow the controls in order and verify each result? Does each result sit under the step that produced it? |
| Parade Route Files | One native file tree contains all three exact relative paths in any order. | Does each file have a brief, accurate description? Can the marshal distinguish the two turn lists? |

### Canvas boards

Each check reads a board behind a Canvas block. It finds each required
object by its source name. IDs can differ. Names must be unambiguous
within the board. The board must declare the family in the table. Readers
check the layout, the labels and the surrounding page.

| Case | Board family | Structural checks | Human review |
| --- | --- | --- | --- |
| Lighthouse Logbook Records | `data-model` | The checks cover `keeper-logbooks`, `logbook-entries` and `trainer`. The `trainer` wire starts and ends on the Keeper card. | Can the reader tell which counts are optional and which field holds the trainer? |
| Marsh Bird Count Records | `data-model` | Two relations, `observer-link` and `species-link`. For `join-record`, Sighting connects to both Observer and Species, and no wire joins those two directly. | Can the reader explain how one sighting links an observer to a species? |
| Brackmoor Dig Team | `hierarchy` | The direct supervisor and the chain to the director follow the source. | Can the reader distinguish where a volunteer works from who gives instructions? |
| Solar Garden Systems | `system-map` | One team owns the meter. Both one-way feeds point to the correct recipient. | Can the reader distinguish the requester from the service that sends the data back? |
| Hardening a Chisel | `flow` | A retry passes through the required step. Two separate failure paths reach a stop. | Can the reader follow a retry, respect the limit and tell when to stop immediately? |
| Stage Light Cue | `state-machine` | Seven source checks and one layout observation, as described below. | Does each label name the action that causes the change? Can the reader follow an abort back to a countdown? |

A relation passes when all of these are true.

- Each record is one entity card with the exact record name.
- Exactly one wire joins the two cards. For `trainer`, both ends are on
  the same card.
- Each end attaches to the exact field row through its `rowId`. An end on
  the card edge fails. A collapsed card fails, because it draws no rows.
- Each end has the expected count of `1`, `0..1`, `0..*` or `1..*`.

The count at an end tells how many records of that end take part. A
keeper can have many logbooks or none, so the Logbook end has `0..*`.
Every logbook has one keeper, so the Keeper end has `1`. A wire can start
from either card. The check fails when the two counts change places.

| Relation | Row and count at one end | Row and count at the other end |
| --- | --- | --- |
| `keeper-logbooks` | `Logbook.keeper_id`, `0..*` | `Keeper.id`, `1` |
| `logbook-entries` | `Entry.logbook_id`, `1..*` | `Logbook.id`, `1` |
| `trainer` | `Keeper.trainer_id`, `0..*` | `Keeper.id`, `0..1` |
| `observer-link` | `Sighting.observer_id`, `1..*` | `Observer.id`, `1` |
| `species-link` | `Sighting.species_id`, `0..*` | `Species.id`, `1` |

Connections to sticky notes never count as routes, even when one note
explains two steps. The scorer checks the set of possible destinations
separately from the action that takes a reader there. A line with no
arrowhead or two arrowheads counts in both directions for that set.
A required action needs one directed path between its states.
The scorer matches state names first. It can follow a path through a
shape with no name, a shape of type `decision` or a diamond. It treats
any other named shape on that path as an extra state.

On a direct wire, put the condition in square brackets. At a decision,
the exit can name the condition or answer the question with Yes/No,
Y/N or true/false. An unlabeled exit counts as Yes. Two exits that
claim the same required condition fail the check. If the source names
the opposite condition, a rule can set `opposite` to that wording.
Then a No answer to the opposite question proves the required condition.

| Source check | What passes |
| --- | --- |
| `exits` | Idle leads only to Ready. Ready leads to Idle or Countdown. Countdown leads to Hold or Shown. |
| `guard` | The transition from Ready to Countdown requires `stage clear`. A bracketed condition on the arrow or a decision with a matching exit can express it. |
| `triggers` | Start, Abort and Reset label the correct transitions. |
| `recovery` | Countdown leads to Hold, then Hold leads to Ready. |
| `hold-exits` | Ready is the only next state from Hold. |
| `terminal` | Countdown leads to Shown. No other state follows Shown. |
| `no-shortcut` | Every route from Hold to Countdown passes through Ready. The required route exists. |

The separate `guard-notation` layout match reports a bracketed label on a
direct wire. A decision can preserve every source match without matching
that convention. The scorer recognizes exact state names and a limited
set of trigger and guard forms. Finding the action name alone cannot tell
whether the sentence negates it. Readers check the meaning of the labels,
the denied path and any claims in the surrounding text.

For a hierarchy, plain lines and consistently directed arrows can describe
the same chain. A path to the root that bypasses a required parent fails.
The ownership check uses the Canvas overlap threshold for sections. A part
inside two named owner sections fails. One-way feeds need one arrowhead
in the stated direction. A request with a reply is a separate reader task.

In a flow, a decision can sit between named steps. A path back to a
required step must visit the specified intermediate step, even if the
writer adds more decisions. A stop can lead to an end marker. It cannot
lead back into the work. Readers verify the exit conditions and retry count.

These checks cannot credit a correct relation drawn in HTML, an image or
prose. They do not check row key badges or the meaning of notes. A match
on one board cannot rule out a contradiction elsewhere on the page.

### Comparison checks

For Book Returns, compare the label and count of each branch, including
the branch with zero returns. Accept a single bar series in either
orientation or a two-column lookup table. The reader must still be able
to find each value and distinguish zero from an unreported count.

Each matrix check below uses the first cell in a row as its key. It matches the
other cells by column name. Rows and data columns can appear in any order.
Required keys and headers must be unique. Formatting can vary.

| Case | What passes | What the reader checks |
| --- | --- | --- |
| Ice Rink Controls | One structured table gives the exact Yes or No for all nine role and control pairs. Either roles or controls can name the rows. | Who can cover each duty. |
| Loom Spools | One structured table uses Width (mm) and Mass (g) as headers. Each spool has both exact numbers without units in its cells. | Which spool fits and how far the others exceed each limit. |
| Paper Glider Trials | One scatter chart preserves all six pairs in any order, with height first. The focal point at (90, 95) shows 90 cm and 95 cm in that order. Its label or the chart summary names A5. | Whether the axes and rendered label are clear, which flight to repeat and whether the page invents a cause. |

The checks compare source literals with typed data. They cannot credit
equivalent wording or detect contradictory prose elsewhere on the page.
The scatter check rejects an A5 label on another flight. It does not grade the other flight codes.

## Running

From the repository root, run `make link` in a Core worktree. Use an
external scratch directory for each run. The commands below use
`$CONTROL` and `$CANDIDATE` for those directories.

```sh
runner=evals/quality-climb/writing/run.ts
bun "$runner" packets
bun "$runner" questions
bun "$runner" review --only book-returns
bun "$runner" score "$CONTROL"
bun "$runner" grade "$CONTROL"
bun "$runner" compare "$CONTROL" "$CANDIDATE"
bun "$runner" compare "$CONTROL" "$CANDIDATE" --only print-desk,book-returns
bun "$runner" packets --transfer
bun "$runner" questions --transfer
bun "$runner" score "$CANDIDATE" --transfer
bun "$runner" grade "$CANDIDATE" --transfer
bun test ./evals/quality-climb/writing/run.test.ts
```

1. Run each writer in a fresh context with an empty scratch page. Give
   both writers the same tools, startup instructions and repair budget.
   Ask for the complete page, preserving facts and exceptions.
2. Use the real Docs tools. Run `docs_check` after writing. Permit up to
   two fixes and stop on a clean check. Record failures and advisories.
3. Save each final export as `<id>.json` with keys `sourceHash` from
   the packet and `doc` from the tool. Add `boards` when the page has a
   canvas block, as described in [Export format](#export-format). Keep
   the rendered page and assets for blind review. Save the run metadata
   in `run.json`.
4. Rescore both folders together. The default selects all development
   cases. Use the same `--only` selection when replaying older cases.
   Use separate run folders for the transfer set.
5. Randomize which version appears first. Hide writer identity and scores.
   Collect answers before revealing the source or asking for a preference.

### Export format

Each `<id>.json` file has two required keys and one optional key.

| Key | Required | Value |
| --- | --- | --- |
| `sourceHash` | Yes | The `sourceHash` of the packet that the writer received. |
| `doc` | Yes | The final `doc` from `docs_read`. |
| `boards` | Only for a page with a canvas block | An object. Each key is the block ID of a canvas block in `doc`. Each value is the `canvas` value that `docs_component_read` returns for that block. |

To fill `boards`, do these steps after the writer stops.

1. Find each block in `doc` with `type` set to `canvas`.
2. Call `docs_component_read` with the page path and that block ID.
3. Copy the `canvas` object from the result, unchanged, to `boards`
   under the block ID.

```json
{
  "sourceHash": "<sourceHash from the packet>",
  "doc": { "id": "...", "root": "...", "blocks": { "b7": { "type": "canvas", "props": { "src": "./assets/canvases/panel.canvas.json" }, "children": [] } } },
  "boards": {
    "b7": { "schemaVersion": 1, "id": "panel", "mode": "diagram", "family": "state-machine", "objects": [], "connections": [] }
  }
}
```

A result for an export with `boards` also has `boardsHash`. Supply every board on the page, also for an older case.
Never write a sidecar by hand, and never fill `boards` from the checks.

All metadata fields are required. Use lowercase SHA-256 hex digests
for the full guide and the common writer instructions. Record the Docs
commit in `revision`. Keep provider settings, concurrency, time limits
and repair policy explicit in `settings`. For example, a manifest can use
these fields with the actual hashes for the run.

```json
{
  "label": "control repeat 1",
  "model": "writer-version",
  "effort": "high",
  "revision": "docs-commit",
  "guide": "<sha256 of startup and authoring guide>",
  "instructions": "<sha256 of writer instructions without case data>",
  "settings": "one writer at a time, 15 minutes per page, two fixes"
}
```

The offline commands print JSON and stop on error. Cancel with Ctrl+C.
The caller owns writer execution and supplies the metadata. The evaluator
cannot verify which model actually wrote a page.

## Grade a reader

Keep one private `grades.json` in the run folder for each reader run.
Collect the response first. A reviewer then compares it with the three
reference answers in order. Allow equivalent wording. Mark a missing fact
`missing` and a contradiction `incorrect`. A task succeeds only if all three
answers are correct. Record the evidence for each verdict alongside the run.

Copy the suite, document and optional board hashes from `score`. For example,
this file covers a selection of one page with no boards.

```json
{
  "suite": "<suite hash>",
  "grades": [{
    "id": "book-returns",
    "documentHash": "<document hash>",
    "response": "<the reader’s response>",
    "verdicts": ["correct", "missing", "incorrect"]
  }]
}
```

Run `grade` with the same selection. Supply `boardsHash` if the page had one.
The command rejects missing, repeated or mismatched grades. It counts the
reviewer’s verdicts and omits the private response from its report.
It cannot judge the prose or verify that a reviewer used the right render.
Keep the actual render, linked pages and media with the response.

## Results

Save standard output in the run folder. Report `sourceMatches` and
`layoutMatches` separately. The combined count describes automated checks,
never reader success. Pages in `readerOnly` have no automated checks.
Include them in the blind reading run. A completed run can contain failed
checks. Compare the check IDs in `newlyPassing` and `newlyFailing` even
when totals match. Inspect the page, rule and matching blocks in each run.
The suite hash covers the sources, selected IDs, rules and runner code.
It also covers the reader protocol when you select a transfer task.
Record the evaluator commit too, since it pins the Docs schema.

Comparisons reject changes to effort, instructions or settings. A model
comparison also requires a fixed guide and revision. A change to both guide
and revision measures the combined change. Only claim a model advantage
after repeated runs and blind evaluation on fresh tasks.

## Private

Keep exports, renderings, notes, response keys for private cases and
individual votes outside Git. A page must contain only the requested
material. Flag invented facts, tool instructions, writer identity and
private data. Give each writer access only to its own task.

## Reports

Keep a scratch folder per experiment and repeat, named by date, change and
repeat number. Save the paired report, both manifests and exports, reader
answers, supporting passages and verdicts there. Record completion failures
and skips. Report task success and structural changes separately. Show
differences across at least three runs per version before drawing conclusions.

## Known deviations

Authors have seen these development cases. Freeze new tasks separately
before comparing a new model. Keep them out of guide tuning until the
comparison ends. Add a regression case when a review changes the guide.
Test an alternate valid layout and a page with a wrong fact before promoting
a rule. Reserve lints for requirements that the program can verify.
See [how to use comparison results](../review/README.md#use-the-results).

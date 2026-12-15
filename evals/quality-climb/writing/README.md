# Compare Docs writers

Use the [review queue](../review/README.md) to identify
writing preferences. Test those preferences here on full pages.

## Subject under test

A writer turns a source into a full Docs page for a named reader. The writer
chooses the blocks. Change one thing at a time, such as the model or guide.

[run.ts](run.ts) exports the prompts and reads final pages.
[checks.ts](checks.ts) tests the structure of those pages offline.
A reader answers a practical question about each rendered page.
A reviewer checks the answer against the source. Keep those results separate.

## Evidence

Use the final `doc` from `docs_read`. The evaluator follows `children` in
order within each parent. It reads block types, rich text spans and typed
props. It checks exact source literals, such as commands and button names.
It also checks positions, emphasis, table rows and category counts.
A missing pattern fails that check. A malformed export stops the run.

Each pass records the matching block IDs. A heading after a note proves
their order. Only a reader can tell whether that heading explains the
right check. The runner uses no tool traces, prose judge or model API.

## Cases

[sources.json](sources.json) holds 29 fictional tasks. Each has a unique
`id`, a `title`, a `reader`, a `source`, a `question` and three reference
`answers`. Eleven come from earlier writing trials. Book Returns adds a
comparison that also requires exact counts. Trail Survey Results and
Resetting a Field Recorder test how writers group facts. Receiving Prints
for Framing tests an optional step. Ice Rink Controls, Loom Spools and
Paper Glider Trials test comparisons. Six more tasks cover navigation,
alerts, machine output, instructions, a setting change and a program.
Three tasks test paired examples, a capacity warning and a lookup exception.
Two more test an ordered procedure and a file lookup.
All are development cases.

Give writers only their own `input` from `packets`. The source hash covers
that exact UTF-8 string, including its title and audience. Give readers
only the rendered page and its entry from `questions`. Reserve `review`
for grading after each reader records an answer.

## Baselines

| Measure | Evidence | Pass condition |
| --- | --- | --- |
| Complete run | Selected exports | Each selected ID has a valid, nonempty page with its original title and input hash. |
| Structure | Saved Docs blocks | Each named check finds its full pattern within one group of siblings and their direct children. |
| Task success | Blind reader response | Score each of the three answers separately. Allow equivalent wording. Require all facts in that answer and no contradiction. |

Keep the accepted version as the control. Record unsupported claims,
missing facts and any exposure of private information separately.
The trail check looks for two adjacent bullets with two direct bullet
children each. The recorder check accepts two adjacent, nonempty, unordered
bullets inside one callout before any heading. They can also be the first
two siblings immediately after the callout. A checkbox cannot count as a
bullet. Readers check which details support each outcome and whether
the warning explains both consequences. The quilt and framing tasks have
reader questions only. For framing, check what the clerk does on each
path and where both paths resume the same work.

### Navigation, alerts and machine output

These preferences apply only to their own cases. Record reader observations
separately from the three reference answers.

| Case | Structural check | Human review |
| --- | --- | --- |
| Honey Refill Counter | Reader only. | Ask the reader to point to the calculation. Do headings lead there by task? Does the rule precede the worked example? Does the page define tare near its first use? |
| Butterfly House Exit | A callout has a nonempty title, no body text and exactly one child. That child is a nonempty unordered bullet with no children. | Does the title identify the risk or action? Does the bullet give the full rule for leaving? |
| Rain Gauge Report | One code block preserves all three lines exactly. An entry in its `props.annotations` has `lines` set to `"2"` and a nonblank `note`. | Does the note explain why the dashes mean a missing reading? |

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
| Aquarium Readings | Two nonempty headings under one parent separate the requests from the responses. Each request matches the response at the same position. | Do the headings identify each group? Can the reader match each tank to its temperature and unit? |
| Filling the Lemonade Dispenser | A warning callout has the exact number 24 and unit L together in its title. | Does the title make the maximum clear? Can the reader find the spill risk and where to keep the excess? |
| Instrument Loan Periods | Reader only. | Ask the reader to point to both cello periods. Does the writer keep the summer exception with the usual value? Can the reader tell which instruments it affects? |

The aquarium check counts each of the six exact payload lines once across
all code blocks. Each group can use one multiline block or one block per
line. Blank lines do not count. Both groups can use the same new order.
The check ignores heading wording and code blocks with no payload lines.
The capacity check accepts optional space between the number and unit.
Readers check the meaning of the title and any conflicting claims.

### Ordered steps and file lookup

| Case | Structural check | Human review |
| --- | --- | --- |
| Starting the Cider Press Simulator | Three adjacent nonempty ordered list items share a parent. Checkboxes do not count. | Can the guide follow the controls in order and verify each result? Does each result sit under the step that produced it? |
| Parade Route Files | One native file tree contains all three exact relative paths in any order. | Does each file have a brief, accurate description? Can the marshal distinguish the two turn lists? |

### Comparison checks

Each table check uses the first cell in a row as its key. It matches the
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
bun "$runner" compare "$CONTROL" "$CANDIDATE"
bun "$runner" compare "$CONTROL" "$CANDIDATE" --only print-desk,book-returns
bun test ./evals/quality-climb/writing/run.test.ts
```

1. Run each writer in a fresh context with an empty scratch page. Give
   both writers the same tools, startup instructions and repair budget.
   Ask for the complete page, preserving facts and exceptions.
2. Use the real Docs tools. Run `docs_check` after writing. Permit up to
   two fixes and stop on a clean check. Record failures and advisories.
3. Save each final export as `<id>.json` with keys `sourceHash` from
   the packet and `doc` from the tool. Keep the rendered page and assets
   for blind review. Save the run metadata in `run.json`.
4. Rescore both folders together. Use the same explicit `--only` selection
   when replaying older cases. Omitting it requires every case.
5. Randomize which version appears first. Hide writer identity and scores.
   Collect answers before revealing the source or asking for a preference.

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

## Results

Save standard output in the run folder. A completed run can contain failed
checks. Compare the check IDs in `newlyPassing` and `newlyFailing` even
when totals match. Inspect the page, rule and matching blocks in each run.
The suite hash covers the sources, selected IDs, rules and runner code.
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
Promote only measurable patterns to a lint after testing both compliant
and noncompliant pages.

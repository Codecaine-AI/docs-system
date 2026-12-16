# Check transfer with readers

Use `--transfer` to select [five reader tasks](reader-sources.json) on new
subjects. They are separate from routine development runs. The tasks
and answers are public, so use fresh, private cases for a blind model
comparison. Only a reader can establish task success.

## What each task tests

| Task | The reader must | The failure to catch | Earlier subject |
| --- | --- | --- | --- |
| `cash-box-count` | Run a counter that another person set up, clear a jam and stop at the limit. | The reader repeats the setup, erases a count or clears a third jam. | `timing-a-relay` |
| `letter-sheets` | Follow a shared preparation on another page, leave the task for a top-up and resume. | The reader cannot reach the other page, or resumes at the wrong sheet. | None |
| `sauna-session-times` | Apply one changed value on three dates. | The reader applies the change too early or too late, or misses the exception. | `tool-library-loans`, `instrument-loans` |
| `towpath-bat-count` | Copy two exact counts, then report a silent detector and a failed one. | The reader reports the failed detector as 0, or leaves out the silent one. | `rain-gauge`, `book-returns` |
| `compost-mix` | Finish the job while the interactive example is unavailable. | The reader waits for the example, or cannot work out the mix. | None |

Earlier subjects are [development tasks](sources.json) that test the same
need. Each failure is plausible. A reader study must establish which
failures occur.

## Prepare a run

1. Keep these tasks out of guide tuning. If a result changes the guide,
   move that task to the development set and replace it with a new subject.
2. Use a separate folder for each transfer run and run all commands with
   `--transfer`. Each task has an empty automatic checklist. The score
   report lists all five in `readerOnly`.
3. Before writing `letter-sheets`, use the Docs tools to create the
   destination in the scratch docs root. Use the path, title and two
   sections under `Existing page` in its source. Use the same page for
   every version. A missing destination is a run error.
4. Follow the [writing instructions](README.md#running). Give each writer
   only its own input from `packets --transfer`. Save its final export.
5. Serve the scratch root with the real app. Never serve real user docs.

   ```sh
   bun run docs serve --standalone --root <scratch docs root> --port <port>
   ```

Use the same starting point and viewport for all versions of a task.
Record both in the run notes.

| Task | The reader starts | Condition |
| --- | --- | --- |
| `cash-box-count` | At the top of the page | None. |
| `letter-sheets` | At the top of the written page | The reader can follow any link on the page. The page tree and search are off limits. |
| `sauna-session-times` | At the top of the page | None. |
| `towpath-bat-count` | At the top of the page | No hover. Use a touch viewport or keep the pointer off the page. |
| `compost-mix` | At the top of the page | No interactive block works. Leave the app undeclared. If the writer embeds `mix-checker`, check that the page shows “App not available here”. Keep the surrounding text visible. |

## Run a reader

Use `questions --transfer` to collect responses. Run `score` to get the page
hashes. Open `review` only after recording the responses. Save the verdicts
before you run `grade`.

```sh
runner=evals/quality-climb/writing/run.ts
bun "$runner" questions --transfer
bun "$runner" score "$CANDIDATE" --transfer
bun "$runner" review --transfer
bun "$runner" grade "$CANDIDATE" --transfer
```

- A reader is a person, or a model in a new context. Give a model the
  rendered page, such as a browser view. Never give it the export.
- Give the reader the page, the question from `questions` and the
  condition. The reader never sees the source, a score, the writer's
  identity or another version of the same task.
- One reader reads one version of a task. With human readers, alternate
  the version that each reader gets from task to task.
- The reader answers in their own words and points to the passage behind
  each answer. Save the response before anyone opens `review`.

## Grade the answers

Grade as the README describes in [Grade a reader](README.md#grade-a-reader).
Give each of the three reference answers one verdict.

- Accept equivalent wording. Require each exact number, time, name and
  count in the reference answer.
- A task succeeds only with three `correct` verdicts.
- Grade the response, never the page. A page with an unexpected layout
  succeeds when its reader answers correctly. A tidy page fails when its
  reader does not.
- If a model drafts verdicts, check them against human grades on saved
  responses, including wrong answers. Resolve disagreements before counting a result.

## Record what the page did

A person records these observations as yes or no, with block IDs, in the
run notes. They explain a result. They never change a verdict and never
enter `score`. Do not turn one into a rule in `checks.ts` before a page
that passes and a page that fails both exist.

For `letter-sheets`, read the export and the render.

- A text span has `attributes.reference` with `kind` set to `doc`. Its
  `path` names `paper-studio/prepare-the-pulp-vat`. The stored path can
  also start with `docs/` or end in `.md`, `.mdx` or `/doc.json`. A plain
  `link` attribute, or a path typed as text, is not a typed reference.
- A typed reference stands where the page first sends the reader to
  prepare the vat, before the first sheet.
- The thin-vat instruction names the destination at that point.
- The test sheet and the next sheet number stand with the thin-vat
  instruction, where the reader lands on return.
- The reader opened the destination from the page and came back without
  help. Note how the reader returned.

For the other tasks, record one fact each.

- `cash-box-count`: the reader found the limit of 300 coins before the
  first pour.
- `sauna-session-times`: the reader found the Thursday exception without
  a prompt.
- `towpath-bat-count`: the reader read both counts without hover.
- `compost-mix`: the page shows the example as an embed. If it does not,
  the run tested the written rule only.

## Read the results

- Compare a control guide with a candidate guide on the same tasks, model
  and settings. Report successful tasks of 5 and correct answers of 15
  for each version and repeat. Use three repeats or more.
- Report these five apart from the development cases.
- Compare each new task with its earlier subject under one guide. Success
  on the earlier subject with failure on the new one points to a rule
  that fits only one subject.
- For each failed answer, read the page and the response. Sort the cause
  into the page, the run setup or the task. A person decides the cause
  before anyone changes the guide or the task.
- Five tasks can show where a rule fails. They cannot prove that a guide
  is better.

## Limits

- Before a comparison, give each task to one reader on a verified page.
  Fix any ambiguity in the task or the reference answers.
- The task author read the candidate guide before writing the tasks. The
  tasks can favor its wording.
- Each rule has one new subject. One subject cannot separate the rule
  from the subject.
- The runner cannot check the render, the condition or what the reader
  saw. Keep the render, the linked page and the notes with the response.

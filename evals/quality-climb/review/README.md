# Review Docs comparisons

The queue has 245 comparisons in 49 batches of five. Batches 1–32 keep
their original 160 comparisons. The [audit](audit.ts) lists 17 follow-up
topics in batches 33–49. A reviewer who submitted the first 32 batches
can start with batch 33. Submission of batch 49 ends a complete queue.

- **Batches** lists unfinished batches first. The queue selects the first
  draft, then the first unfinished batch if there is no draft. **Resume batch**
  opens the first unanswered question. **Review choices** opens a full draft.
  The dashboard counts all five comparisons only after submission.
- **Backlog** shows the evidence and checks for each decision. Select
  **Open batch** or **Revisit batch** to select that topic in **Batches**.
- **Implementation** lists work on the guide, checks, fixtures and reader
  tests. This work does not count toward review progress.

Each pair shows two versions of the same fictional task. A chapter link
in A changes only A. A link in B changes only B. In batch 42, follow a
page link and press Escape to return to the link. Batch 32 uses stills.
Batch 49 includes a playable clip, a filter, a local app and an unavailable
app. These examples work without external services.

Add an optional note, then choose A, B, Tie or Neither. Each choice opens
the next unanswered question. After five answers, select a summary row
to change your choice. Submission locks the batch. Use **View results**
to read submitted choices.

## Run from the repository root

Use a scratch output path outside the checkout. The first command creates
one self-contained file. Open it in a browser that allows local storage.
Use **Download choices** to export drafts and completed reviews.

```sh
bun evals/quality-climb/review/build.ts /tmp/docs-comparisons.html
bun test ./evals/quality-climb/review/review.test.ts
```

To test the hosted version, build with `--hub`. The browser check uses
Playwright Chromium and intercepts every request. It exercises a failed
submission, a retry, a reload and both layouts without contacting a server.

```sh
bun evals/quality-climb/review/build.ts /tmp/docs-hub.html --hub
node evals/quality-climb/review/verify.mjs /tmp/docs-hub.html
```

## Private hosting

Give each reviewer a separate private origin and receipt store. The host
serves the HTML and a same-origin `/api/reviews` endpoint. Keep both private
and disable caching. Draft choices and notes stay in the current browser.

- GET returns `{ "ok": true, "receipts": [] }` with the submitted
  [receipts](progress.ts) for the published batch revisions.
- POST accepts one JSON receipt. Validate the batch ID, revision, five
  ordered pair IDs, choices and comments against the published catalog.
- Store each receipt once. Return HTTP 200 and `{ "ok": true }` for a new
  receipt or an identical retry. Return HTTP 409 for a conflicting receipt.

## Maintain the catalog

Keep published batches in order. For a follow-up, use a new batch ID and
five new pair IDs. Change one writing or layout choice per pair. Keep the
facts identical and check both options at both widths.

The [catalog](catalog.ts) hashes the ordered pairs, including their questions,
chapters, assets and presentation settings. Changing these inputs starts a
new revision. Record new batch IDs and revisions in [review.test.ts](review.test.ts).
Verify that earlier IDs, revisions and order stay intact.

Use `group(parent, ...children)` to put details under a bullet or inside
a callout. Each child goes through the same validation as a top-level block.
Compare the rendered versions to check that the grouping is visible.

Use `section(anchor, title, true)` to begin a related page. The same helper
without the last argument marks a heading on the current page. Use
`pageLink(label, anchor)` for a typed reference to another page in that
version. Use `jump(label, anchor)` to reach a heading on the current page.
Earlier comparisons keep their original chapter jumps.

The media allowlist in [live-media.ts](cases/live-media.ts) matches the
block type, properties and exact asset. Keep examples self-contained.
Check interactive controls in the hosted build with requests intercepted.

## What each batch tests

The initial eight batches include all 16 registered component families.
They use 22 block types. Live HTML, video and app embeds are excluded.
These are examples for discovering preferences. A vote alone cannot show
whether a reader got the right answer.

The next three batches cover warnings and examples, decisions and optional
steps, and reading charts, roles and measurements. Keep follow-ups under
new IDs so a reviewer can return to the original comparison. Record a
rejection of both versions separately from a tie.

Batches 12 to 14 test callout boundaries, section navigation and technical
examples. In batch 12, only the parent of the bullets changes. Both versions
use the same callout, wording and reading order.

Batches 15 to 17 compare warning titles, instruction wording and code
annotations. Batch 15 shows only the bold title in the header. Screen
readers still announce the warning. Both versions keep identical bullets.
The optional presentation setting participates in the batch revision.
Earlier batches retain their original headers.

Batch 18 uses the same title-only header for all five callout tones.
The two versions differ only in the title. Batch 19 compares table layouts.
Batch 20 groups requests and responses by direction or by case. The cases
vary the number of requests and whether a response repeats its identifier.
Keep the payloads identical when testing another grouping.

Batch 21 compares steps, bullets and checklists. The checkboxes show
task status. Batch 22 compares file paths, file trees and file notes.
Batch 23 revisits the five wording choices in batch 16 on new subjects.
It reverses the sides and changes the order to help check for a preference
for one side.

Batches 24 to 27 cover wording, links between pages, troubleshooting
and dense tables. Batches 28 to 32 cover technical examples, technical
views, diagrams, charts and media. The audit lists each topic's five
decisions in comparison order. The state and record examples in batch 30
and four chart examples in batch 31 use illustrations.

| Batches | Follow-up decisions |
| --- | --- |
| 33–34 | Read both ends of a data relationship, follow joins and check fields. |
| 35–37 | Trace state changes, ownership, system boundaries, routes and retries on Canvas. |
| 38–41 | Read sequences, workflow dependencies, records, operations, code changes, files and API replies. |
| 42–43 | Follow a guide across pages, resume after a detour and recover during a long task. |
| 44–45 | Find precise values and missing readings in native charts and apply table exceptions. |
| 46–47 | Compare all five callout tones with their labels visible, then read definitions, roles and changes. |
| 48–49 | Read screen details, play a clip, try controls and recover when an app is offline. |

## Use the results

The [audit](audit.ts) records the guidance and checks at the time each
comparison was planned. Use the [writer evaluation](../writing/README.md)
for the current checks. Keep the published cases and their revisions stable.

A preference tells you which page someone chose. To check what they understood,
ask them to do the task before you ask which version they prefer.

1. Describe the reader’s goal, starting point and consequence of a mistake.
   Keep the pair ID, revision and notes in the private record.
2. Look for the same need on another subject. Reverse sides and look for a
   counterexample. If the answer changes, describe when each option helps.
3. Put general planning advice in the guide that `docs_begin` returns.
   Put block choices in the shared map. Reserve card details for the block
   that needs them. Test the actual messages a writer receives.
4. Add an unrelated [writing task](../writing/README.md) without prescribing
   the layout. Test an error and an alternative that keeps the facts intact.
   Keep a convention separate from a check of source values.
5. Ask a fresh reader to use the rendered page. Record each answer before
   showing the key. Keep votes, notes and unseen prompts outside Git.

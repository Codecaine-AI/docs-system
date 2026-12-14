# Review five Docs comparisons

Pick a batch on the dashboard. The count shows unanswered questions,
including progress in drafts. The second count shows submitted batches.
Open any question, or start with the first unanswered one.

Each pair uses the Docs viewer to show two versions of the same fictional
task. Enter an optional note before choosing A, B, Tie or Neither. Each
choice opens the next unanswered question. The fifth opens a summary.
Select a row to edit it. Submitting locks that batch. Return to the queue
when ready for another five.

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

## Extend the queue

Add five pairs with new IDs to [cases](cases) and append a batch to
[catalog.ts](catalog.ts). Keep the same facts on both sides. Change one
writing or layout choice. Check every alternative at both widths. Keep
published batches intact. The hash covers each question, both documents,
their assets and their order. Editing those inputs starts a new revision.
Record each new batch ID and revision in the published list in
[review.test.ts](review.test.ts). A new batch must leave the previous
IDs, revisions and order intact.

Use `group(parent, ...children)` to put details under a bullet or inside
a callout. Each child goes through the same validation as a top-level block.
Compare the rendered versions to check that the grouping is visible.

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

Use the pair ID, revision and note to describe when a preference applies.
Check it on a second subject. Add a case to the [writer evaluation](../writing/README.md)
with a source, question and expected answer. Give a deterministic lint
both a passing and a failing example. Keep subjective decisions in reader
reviews. Keep private votes and unseen evaluation prompts out of this folder.

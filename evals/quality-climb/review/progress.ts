import type { Topic } from "./audit"
import { Schema } from "effect"
import type { Batch } from "./catalog"

export const Preference = Schema.Literals(["A", "B", "Tie", "Neither"])
const fields = { id: Schema.String, comment: Schema.String.check(Schema.isMaxLength(2000)) }
const ballot = { batch: Schema.String, revision: Schema.String }
export const Draft = Schema.Struct({
  ...ballot,
  pairs: Schema.Array(Schema.Struct({ ...fields, preference: Schema.NullOr(Preference) })),
})
export const Receipt = Schema.Struct({
  ...ballot,
  pairs: Schema.Array(Schema.Struct({ ...fields, preference: Preference })),
})
export const Results = Schema.Struct({ ok: Schema.Literal(true), receipts: Schema.Array(Receipt) })
export const Progress = Schema.Struct({ draft: Draft, finished: Schema.Boolean })
export type Progress = typeof Progress.Type
export type Draft = typeof Draft.Type
export type Receipt = typeof Receipt.Type

export const count = (item: Draft) => item.pairs.filter(p => p.preference !== null).length
export const firstUnanswered = (item: Draft) => item.pairs.findIndex(p => p.preference === null)
export const key = (batch: Batch) => "docs-review-v1/" + batch.id + "/" + batch.revision

function matches(batch: Batch, draft: Draft) {
  return draft.batch === batch.id && draft.revision === batch.revision &&
    draft.pairs.length === batch.pairs.length && draft.pairs.every((p, i) => p.id === batch.pairs[i].id)
}

export function restore(batch: Batch, receipts: readonly Receipt[], stored: string | null): Progress {
  const receipt = receipts.find(r => r.batch === batch.id && r.revision === batch.revision)
  if (receipt) {
    if (!matches(batch, receipt)) throw Error("Unexpected receipt for " + batch.id)
    return { draft: receipt, finished: true }
  }
  if (stored) {
    const draft = Schema.decodeUnknownSync(Draft)(JSON.parse(stored))
    if (!matches(batch, draft)) throw Error("Unexpected draft for " + batch.id)
    return { draft, finished: false }
  }
  return { draft: {
    batch: batch.id, revision: batch.revision,
    pairs: batch.pairs.map(({ id }) => ({ id, preference: null, comment: "" })),
  }, finished: false }
}

// Resume a started batch before suggesting new work. Never open a new batch automatically.
export function nextBatch(progress: readonly Progress[]) {
  const started = progress.findIndex(p => !p.finished && p.draft.pairs.some(row => row.preference || row.comment))
  return started < 0 ? progress.findIndex(p => !p.finished) : started
}

// Published batches and future topics share an ID only when a topic ships.
// A local draft is resumable, but cannot satisfy any part of the checkpoint.
export function totals(progress: readonly Progress[], topics: readonly Topic[]) {
  const published = new Set(progress.map(p => p.draft.batch))
  const planned = topics.filter(t => !published.has(t.id))
  const pending = planned.reduce((n, topic) => n + topic.decisions.length, 0)
  const completed = progress.reduce((n, p) => n + (p.finished ? p.draft.pairs.length : 0), 0)
  const available = progress.reduce((n, p) => n + (p.finished ? 0 : p.draft.pairs.length), 0)
  return { planned, pending, completed, available, remaining: available + pending, total: completed + available + pending }
}

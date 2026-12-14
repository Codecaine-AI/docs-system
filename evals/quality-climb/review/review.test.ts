import { expect, test } from "bun:test"
import { ALL_COMPONENTS } from "@codecaine-ai/docs-model"
import { Schema } from "effect"
import { block, p, type Comparison } from "./case"
import { catalog } from "./catalog"
import { count, firstUnanswered, nextBatch, Receipt, Results, restore } from "./progress"

const batches = catalog()

test("eight batches of five cover every registered family and bundle each image", () => {
  expect(batches).toHaveLength(8)
  const types = new Set<string>()
  for (const batch of batches) {
    expect(batch.pairs).toHaveLength(5)
    for (const { A, B } of batch.pairs) {
      for (const { doc, assets } of [A, B]) {
        for (const id of doc.blocks[doc.root].children) {
          const { type, props } = doc.blocks[id]
          types.add(type)
          if (type === "image") expect(assets[String(props.src)]).toMatch(/^data:image\/.+/)
          if (type === "image-grid") {
            const images = props.images
            if (!Array.isArray(images) || images.length < 2) throw Error("Invalid grid " + id)
            for (const { src } of images) expect(assets[src]).toMatch(/^data:image\/.+/)
          }
        }
      }
    }
  }
  expect(types.has("image") && types.has("image-grid")).toBe(true)
  expect(ALL_COMPONENTS).toHaveLength(16)
  for (const { manifest } of ALL_COMPONENTS) {
    expect(manifest.ownedTypes.some(type => types.has(type)), manifest.ownedTypes.join(", ")).toBe(true)
  }
})

const cases: Comparison[] = Array.from({ length: 5 }, (_, i) => ({
  id: "pair-" + i, title: "Title", question: "Which is clearer?", A: [p("One")], B: [p("Two")],
}))
const group = (pairs = cases): [string, string, Comparison[]] => ["one", "One", pairs]
const edit = (change: Partial<Comparison>) => group([{ ...cases[0], ...change }, ...cases.slice(1)])

test("rejects duplicate IDs across batches, wrong batch size and malformed comparisons", () => {
  expect(() => catalog([group(), ["two", "Two", cases]])).toThrow()
  expect(() => catalog([group(cases.slice(1))])).toThrow()
  for (const change of [
    { id: "bad id" }, { id: cases[1].id }, { question: " " }, { title: "" },
    { A: cases[0].B }, { B: [] }, { A: [block("canvas", { src: "./assets/a.json" }, undefined, {})] },
  ]) expect(() => catalog([edit(change)])).toThrow()
})

test("appending a batch preserves the revision but editing an option changes it", () => {
  const [original] = catalog([group()])
  const [after] = catalog([group(), ["two", "Two", cases.map(c => ({ ...c, id: "new-" + c.id }))]])
  expect(after.revision).toBe(original.revision)
  expect(catalog([edit({ B: [p("Three")] })])[0].revision).not.toBe(original.revision)
})

const [batch, other] = batches
const fresh = restore(batch, [], null)
const choices = ["A", "B", "Tie", "Neither", "A"] as const
const receipt: Receipt = {
  batch: batch.id, revision: batch.revision,
  pairs: batch.pairs.map(({ id }, i) => ({ id, preference: choices[i], comment: "Reason " + i })),
}
const partial = { ...receipt, pairs: receipt.pairs.map((row, i) => i === 1 ? { ...row, preference: null } : row) }

test("recovers comments and votes around a gap and ignores stale receipts", () => {
  expect(count(fresh.draft)).toBe(0)
  expect(firstUnanswered(fresh.draft)).toBe(0)
  const saved = restore(batch, [{ ...receipt, revision: "old" }], JSON.stringify(partial))
  expect(saved).toEqual({ draft: partial, finished: false })
  expect(count(saved.draft)).toBe(4)
  expect(firstUnanswered(saved.draft)).toBe(1)
})

test("only a matching receipt finishes a batch and it wins over corrupt local data", () => {
  expect(restore(batch, [], JSON.stringify(receipt)).finished).toBe(false)
  const done = restore(batch, [receipt], "{")
  expect(done).toEqual({ draft: receipt, finished: true })
  expect(firstUnanswered(done.draft)).toBe(-1)
  expect(count(done.draft)).toBe(5)
})

test("rejects corrupt drafts, wrong ballots and missing or reordered IDs", () => {
  expect(() => restore(batch, [], "{")).toThrow()
  const invalid = [{ ...receipt.pairs[0], preference: "C" }, ...receipt.pairs.slice(1)]
  for (const change of [{ batch: other.id }, { revision: "old" }, { pairs: invalid }]) {
    expect(() => restore(batch, [], JSON.stringify({ ...receipt, ...change }))).toThrow()
  }
  for (const pairs of [receipt.pairs.slice(1), [...receipt.pairs].reverse()]) {
    expect(() => restore(batch, [], JSON.stringify({ ...receipt, pairs }))).toThrow()
    expect(() => restore(batch, [{ ...receipt, pairs }], null)).toThrow()
  }
})

test("resume even a comment-only draft before fresh work and skip completed batches", () => {
  const done = restore(batch, [receipt], null)
  const blank = restore(other, [], null)
  for (const change of [{ comment: "Check" }, { preference: "Tie" }]) {
    const pairs = [{ ...fresh.draft.pairs[0], ...change }, ...fresh.draft.pairs.slice(1)]
    const started = restore(batch, [], JSON.stringify({ ...fresh.draft, pairs }))
    expect(nextBatch([blank, started])).toBe(1)
  }
  expect(nextBatch([done, blank])).toBe(1)
  expect(nextBatch([done])).toBe(-1)
})

test("results require complete votes and comments of at most 2000 characters", () => {
  const valid = Schema.is(Results)
  const result = (row: object) => {
    const pairs = [{ ...receipt.pairs[0], ...row }, ...receipt.pairs.slice(1)]
    return { ok: true, receipts: [{ ...receipt, pairs }] }
  }
  expect(valid(result({ comment: "x".repeat(2000) }))).toBe(true)
  expect(valid(result({ comment: "x".repeat(2001) }))).toBe(false)
  expect(valid(result({ preference: "C" }))).toBe(false)
  expect(valid({ ok: true, receipts: [partial] })).toBe(false)
  expect(valid({ ok: false, receipts: [receipt] })).toBe(false)
})

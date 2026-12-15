import { expect, test } from "bun:test"
import { ALL_COMPONENTS } from "@codecaine-ai/docs-model"
import { lintDocument } from "@codecaine-ai/docs-model/lint"
import { Schema } from "effect"
import { block, bullet, group as nest, jump, pageLink, p, section, type Comparison } from "./case"
import { catalog } from "./catalog"
import { implementation, plan } from "./audit"
import sources from "../writing/sources.json"
import { exchanges } from "./cases/exchanges"
import { lists } from "./cases/lists"
import { notes } from "./cases/notes"
import { titles } from "./cases/titles"
import { tones } from "./cases/tones"
import { count, firstUnanswered, nextBatch, Receipt, Results, restore, totals } from "./progress"

const batches = catalog()

test("batches of five cover every registered family and bundle each image", () => {
  const types = new Set<string>()
  for (const batch of batches) {
    expect(batch.pairs).toHaveLength(5)
    for (const { A, B } of batch.pairs) {
      for (const { doc, assets } of [A, B]) {
        for (const { id, type, props } of Object.values(doc.blocks)) {
          if (id === doc.root) continue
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
    for (const type of manifest.ownedTypes) expect(types.has(type), type).toBe(true)
  }
})

test("published batches keep their order and revision when the queue grows", () => {
  // Changing a published revision would hide completed reviews on the next load.
  const revisions = {
    systems: "f59099514a10c7c668e666b64b7a503a6e94f78e9611c0b1699f82e3467f2f89",
    reference: "42e1e0c0805f80721ac78b046facadf6b3b2c449d9c057f21fb6dc92821762b3",
    processes: "7cbc3d42cc5ec0b7980bbf54937ab36eacef0e4b0a82774b5aef7a839fb69758",
    charts: "29a96a1f7762d38bd8d42e16210082db3263be6cc2cc6aef686f827128ded079",
    writing: "ae48dddabeae672a35c32f82f1518608e404b987299a914b8ec397a2dd7c3479",
    media: "40eadb8aee32e2bdcc2131e8c9a7d98da5aac533ff81cb6542e4182914c0c447",
    support: "3a7436df44af5bb4fa4e41f66be5629352ec7b676f684d24ee24b7a62913026a",
    handoff: "6b46724af515c1ea90e65f7be702f1bb6150d0bebe3742f39f39fa581e29ef27",
    details: "6d0206fd67cbf8bad25a0036743121e6c2864331300ac147c2ff40fa2e1e5a60",
    branches: "f99c5d7e4c1a6515c69712691872fd618299aedee2e1a6bc2acfe7c8f2286847",
    reading: "6c022e0bef5de6de76b0275d10bd4fdbb519115bd860d9185d49c432a9f8d35c",
    notes: "d36da8cc295e1bf176a0d241c1902d998e01d757e0945194f6a8053a8e535fce",
    navigation: "8b652f8e5aefd8038db633c627d871a4f0c91bd28466038dcd4525ab72b39e22",
    examples: "34db9617df52e69f96ac16cabcbdf9e3f32195e2710037ddde26e0b14deb1b18",
    titles: "6488886c2c72ca48466ff938bbf1c5e245e575272fafd05e896a243d6e732ee5",
    voice: "529fd8dfd7176027b6e395c6a9dd3fbeb12362bf23a3e978e12832f56ed08342",
    annotations: "787923dc3f42b7f504ac1ecfdc42637f52086deb9b36a7360d804279bc52cce1",
    tones: "34912d2d76fde2a56d3c647b60684c9c2b9efee08761013d682b9787ff223ae2",
    lookups: "c2f2309f3d3f5dedfd9ad09ee30dddc0a424768f4795cb7b3593d1ab6e14a5ee",
    exchanges: "ad692a22d1a2b80050bbd14758302bc4272bfd15807e2779b866a7bb6c69b376",
    lists: "ec01f5b8587b8eb5f4568a4c304197dabb662fac770f804b43f4600b96e2c711",
    files: "6284e2c3f8c5e6f29014389a99ea2041ed212f0275186824929d3b3e5c42d374",
    phrasing: "4a179c8553ad674f5bf3ad655297866ab098710998bc9425baf6ce5895842aa0",
    "instruction-context": "8af6265fb9aad3fc1185ac3f0a680cde4c7b9a31d1539e9b25bb35399358d619",
    "guide-routes": "fd215f02b3e37801ccd06d9da876467aab9936b4942ddec3d3942adba84540e3",
    "recovery-paths": "216f66f3df71839f116773790e4e1243b3a1619d15ba42579a910d36951a413b",
    "reference-density": "d1425a5001f7cb587b8edb34ca4ab67024d4d47fe1d39db66aed861182dd5918",
    "example-context": "e73780aa3def81157ebf24647e30b362675d1071e834bd050a8c6c44e5edb742",
    "technical-views": "a36927581dba88e7adfbf28932d7fd8c46a060c282f023000c6ea3247788b216",
    "diagram-reading": "2026892bf5fb3474eed3fb91cf485c7fb0f856c798f42e9a75c2083ae9c32a30",
    "chart-reading": "5f44af9cfed85543e60e89aa34aca5496275b1516510c8bdcc1ce8c8b491ab60",
    "embedded-media": "e2f5952155c1f14fa5c9997b1975f7285e310fa804f8f47d70242f00d86b5caa",
    "model-marks": "56ea405cacb95e4db873abc9fc7f415f9669cd3339a69591051f4f3bc9d5c7e5",
    "model-joins": "b2f3feffe4539de01fcb97004419b8a7cc95fdacfb51cd623d0ff888d914afc9",
    "state-changes": "c0ac6cde1258e5926f034948a38f959ab1a166ea1ba71fa15e5ee50c9a33015b",
    "ownership-maps": "83ee5fc8719851ac7c405d18bb48aa20602f34d2ad4f58a3f98ae1de239f2746",
    "route-tracing": "a1d26bca356774522c27a1c72aaf41e669e0717eaf6a04bf983c394b39151d8a",
    "process-detail": "dc3605753b390d8521eeeed10387826d0c72d774a87ddf4698e9ff0cdf28c36c",
    "record-actions": "5e1b0cd7547c5007382bcbfa2dd0d846b78536089be39335e8d0e1cc0617265e",
    "code-traces": "e2d57356e2ce2d075e2915a9b2c20cf74d0e0bba14541ef30efa712ce0d6c8ca",
    "change-examples": "d4da6dc81ff57d4b87f069800ed30f7c31d371f0d0e3412a262d9d611fdd781e",
    "linked-guides": "f60bd32971d89050ed0f4b79e9d5cedab4253c482ccccad05c889f2d4d65e962",
    "long-tasks": "a2453c6ceb7433b133d79b41bf6dfc4eb9718f967504162c7ed660c3700c5172",
    "chart-values": "9238fa725f756c056cb5520cd06332338b8369d099b55b5f7120bcb976193ba0",
    "table-actions": "3469f51aece86b6f0b7de22ba87155426861bc344e079717110dc8e75b6fcf0c",
    "callout-context": "57df908e301c4e8c120bce7e42eddb8a2fd4f1ba8f035ea29cef8011c285802d",
    "source-writing": "0b7b1063bc63a2460f3dfa699f5db975e2a5e40d47f61d6119e8e93a1e377160",
    "image-access": "f613ff609dfc65317315a555514b26d56927b78b9b7efb57323b4ef249f67afb",
    "live-media": "c617badf2fe2d399ffcd54fef5957fc5e06803b8508664e8d369c8e27bbd1ed0",
  }
  expect(batches.map(b => [b.id, b.revision])).toEqual(Object.entries(revisions))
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

test("preserves real nested blocks and checks their contents when building a page", () => {
  const warning = block("callout", { tone: "warning" })
  const nested = nest(warning, bullet("Export first."), nest(bullet("Reset deletes all takes."), bullet("Even locked takes.")))
  const [batch] = catalog([edit({ A: [nested] })])
  const { doc } = batch.pairs[0].A
  const [parent] = doc.blocks[doc.root].children
  const [first, second] = doc.blocks[parent].children
  expect(doc.blocks[first].type).toBe("list-item")
  expect(doc.blocks[second].children.map(id => doc.blocks[id].text)).toEqual([[{ insert: "Even locked takes." }]])
  expect(() => catalog([edit({ A: [nest(warning, block("html", {}))] })])).toThrow()
  expect(catalog([edit({ A: [nest(warning, bullet("Export first."))] })])[0].revision).not.toBe(batch.revision)
})

test("callout comparisons change only the parent of the bullets", () => {
  for (const { A, B } of notes) {
    const [inside, below] = A[1].children ? [A, B] : [B, A]
    const [intro, { children = [], ...callout }, end] = inside
    expect(inside).toHaveLength(3)
    expect(callout.type).toBe("callout")
    expect([1, 2]).toContain(children.length)
    expect(children.every(child => child.type === "list-item")).toBe(true)
    expect([intro, callout, ...children, end]).toEqual(below)
  }
})

test.each(["titles", "tones"])("%s pairs vary only the title and include the presentation in the revision", (id) => {
  const pairs = id === "titles" ? titles : tones
  const [standard] = catalog([group(pairs)])
  const batch = batches.find(batch => batch.id === id)!
  expect(batch.revision).not.toBe(standard.revision)
  for (const { A, B } of pairs) {
    expect(A[0].props.title).not.toBe(B[0].props.title)
    expect(B).toEqual([{ ...A[0], props: { ...A[0].props, title: B[0].props.title } }])
  }
  for (const { A, B } of batch.pairs) {
    for (const { doc, calloutHeading } of [A, B]) {
      expect(calloutHeading).toBe("title")
      const { findings } = lintDocument(doc, { phase: "complete" })
      expect(findings.filter(f => f.ruleId === "structure.callout-focus")).toEqual([])
    }
  }
})

test("the callout batch includes each tone once", () => {
  expect(tones.map(({ A }) => A[0].props.tone).sort()).toEqual(["decision", "info", "risk", "success", "warning"])
})

test("regrouping requests and responses preserves each request and its matching response", () => {
  for (const { A, B } of exchanges) {
    const [grouped, paired] = A[1].text === "Requests" ? [A, B] : [B, A]
    const split = grouped.findIndex(block => block.type === "heading" && block.text === "Responses")
    const requests = grouped.slice(2, split)
    const responses = grouped.slice(split + 1)
    expect([2, 3]).toContain(requests.length)
    expect(responses).toHaveLength(requests.length)
    expect(paired.filter(block => block.type === "code")).toEqual(requests.flatMap((request, i) => [request, responses[i]]))
  }
})

test("list layouts preserve task order, results and completed work", () => {
  const items = (parts: Comparison["A"]) => parts.filter(part => part.type === "list-item")
  const content = (parts: Comparison["A"]) => items(parts).map(item =>
    [item.text, ...items(item.children ?? []).map(child => child.text)].join(" "))
  const completed = (parts: Comparison["A"]) => items(parts).filter(item => item.props.checked === true).map(item => item.text)
  for (const { A, B } of lists) {
    expect(content(A)).toEqual(content(B))
    expect(completed(A)).toEqual(completed(B))
  }
})

test.each([8, 11, 14, 17, 20])("after %i submitted batches the queue opens the first new batch", (completed) => {
  const receipts = batches.slice(0, completed).map(b => ({
    batch: b.id, revision: b.revision, pairs: b.pairs.map(({ id }) => ({ id, preference: "Tie" as const, comment: "" })),
  }))
  const progress = batches.map(b => restore(b, receipts, null))
  expect(nextBatch(progress)).toBe(completed)
  expect(progress.filter(p => p.finished)).toHaveLength(completed)
  expect(progress.reduce((sum, p) => sum + count(p.draft), 0)).toBe(completed * 5)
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

test("the audit assigns each historical example once and references real writer tasks", () => {
  const topics = [...plan, ...implementation]
  const decisions = topics.flatMap(t => t.decisions)
  expect(new Set(topics.map(t => t.id)).size).toBe(topics.length)
  expect(new Set(decisions.map(d => d.title)).size).toBe(decisions.length)
  const original = [...plan.slice(0, 9), ...implementation]
  const evidence = original.flatMap(t => t.decisions.flatMap(d => d.examples))
  expect(evidence.sort()).toEqual(batches.slice(0, 23).flatMap(b => b.pairs.map(p => p.id)).sort())
  const audited = new Set(batches.slice(0, 32).flatMap(b => b.pairs.map(p => p.id)))
  for (const row of decisions) {
    for (const example of row.examples) expect(audited.has(example), example).toBe(true)
    expect(row.title && row.consistency && row.guidance).toBeTruthy()
    if (row.evaluation) expect(sources.some(s => s.id === row.evaluation)).toBe(true)
  }
  for (const topic of plan) expect(topic.decisions).toHaveLength(5)
  expect(batches.slice(23).map(b => b.id)).toEqual(plan.map(t => t.id))
})

test("only submitted batches advance progress and publishing a topic never increases the total", () => {
  const history = batches.slice(0, 32)
  const unpublished = plan.slice(9)
  const receipts = history.map(b => ({ batch: b.id, revision: b.revision,
    pairs: b.pairs.map(({ id }) => ({ id, preference: "Tie" as const, comment: "" })) }))
  const progress = history.map(b => restore(b, receipts, null))
  const complete = totals(progress, unpublished)
  expect(complete).toMatchObject({ completed: 160, pending: 85, remaining: 85, available: 0, total: 245 })
  expect(complete.planned).toHaveLength(17)
  expect(nextBatch(progress)).toBe(-1)
  const missing = history.map((b, i) => restore(b, receipts.slice(1), JSON.stringify(receipts[i])))
  expect(nextBatch(missing)).toBe(0)
  expect(totals(missing, unpublished)).toMatchObject({ completed: 155, available: 5, remaining: 90, total: 245 })
  const future = catalog([[unpublished[0].id, unpublished[0].title, cases]])[0]
  const opened = restore(future, [], null)
  expect(totals([...progress, opened], unpublished)).toMatchObject({ pending: 80, available: 5, total: 245 })
  expect(totals([...progress, { ...opened, finished: true }], unpublished))
    .toMatchObject({ completed: 165, remaining: 80, available: 0, total: 245 })
})

test("the original receipts open batch 33 and submitting the remaining batches ends the queue", () => {
  const all = batches.map(b => ({ batch: b.id, revision: b.revision,
    pairs: b.pairs.map(({ id }) => ({ id, preference: "Tie" as const, comment: "" })) }))
  expect(batches).toHaveLength(49)
  for (let i = 23; i <= batches.length; i++) {
    const progress = batches.map(b => restore(b, all.slice(0, i), null))
    expect(nextBatch(progress)).toBe(i === batches.length ? -1 : i)
    expect(totals(progress, plan)).toMatchObject({
      completed: i * 5, available: 245 - i * 5, remaining: 245 - i * 5, pending: 0, total: 245,
    })
  }
})

test("a guide link must resolve inside its own version and the destination affects the revision", () => {
  const link = jump("Look up the size", "sizes")
  const target = section("sizes", "Sizes", true)
  expect(() => catalog([edit({ A: [link], B: [p("Size"), target] })])).toThrow("Missing destination")
  expect(() => catalog([edit({ A: [link, target, target] })])).toThrow("Repeated destination")
  const guide = (size: string) => catalog([edit({ A: [link, target, p(size)] })])[0]
  expect(guide("Small").pairs[0].A.related).toHaveLength(1)
  expect(guide("Small").revision).not.toBe(guide("Large").revision)
})

test("typed guide links resolve within one alternative and reject an invalid or self target", () => {
  const start = section("index", "Start Here")
  const child = section("child", "Procedure", true)
  const open = pageLink("Procedure", "child")
  const goBack = pageLink("Start Here", "index")
  const [batch] = catalog([edit({ A: [start, open, child, goBack] })])
  const page = batch.pairs[0].A
  const target = (doc: typeof page.doc) => doc.blocks[doc.blocks.root.children[1]].text?.[0].attributes?.reference
  expect(target(page.doc)).toMatchObject({ kind: "doc", path: page.related![0].doc.id })
  expect(target(page.related![0].doc)?.path).toBe(page.doc.id)
  expect(() => catalog([edit({ A: [start, open] })])).toThrow("Invalid guide reference")
  expect(() => catalog([edit({ A: [start, goBack] })])).toThrow("Invalid guide reference")
})

test("the reader admits only its packaged examples for video, HTML and apps", () => {
  for (const fragment of [
    block("html", { title: "Test", html: "<p>Other</p>" }),
    block("app-embed", { app: "external" }),
    block("video", { url: "https://example.invalid/movie" }),
    block("video", { src: "./assets/videos/print-run.mp4", title: "Label run" }, undefined, "data:video/mp4;base64,XX"),
  ]) {
    expect(() => catalog([edit({ A: [nest(bullet("Fixture"), fragment)] })])).toThrow("Unsupported embed")
  }
})

test("all five native Canvas families, typed page links and live media appear in the follow-ups", () => {
  const families = new Set<string>()
  const types = new Set<string>()
  const combined = new Set<string>()
  let references = 0
  for (const batch of batches.slice(32)) for (const pair of batch.pairs) {
    for (const option of [pair.A, pair.B]) for (const { doc, assets } of [option, ...option.related ?? []]) {
      const local = new Set<string>()
      for (const b of Object.values(doc.blocks)) {
        if (b.id === doc.root) continue
        types.add(b.type)
        local.add(b.type)
        if (b.type === "canvas") {
          const board = assets[String(b.props.src)] as { family: string }
          families.add(board.family)
        }
        references += b.text?.filter(t => t.attributes?.reference?.kind === "doc").length ?? 0
      }
      for (const [x, y] of [["canvas", "structured-table"], ["canvas", "sequence"], ["canvas", "state-shape"],
        ["structured-table", "list-item"], ["state-shape", "interaction-surface"]]) {
        if (local.has(x) && local.has(y)) combined.add(x + "/" + y)
      }
    }
  }
  expect(Array.from(families).sort()).toEqual(["data-model", "flow", "hierarchy", "state-machine", "system-map"])
  expect(combined.size).toBe(5)
  expect(references).toBeGreaterThan(0)
  for (const type of ["app-embed", "html", "video"]) expect(types.has(type)).toBe(true)
})

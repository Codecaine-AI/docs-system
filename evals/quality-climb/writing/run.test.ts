import { describe, expect, test } from "bun:test"
import type { DocBlock, DocDocument } from "@codecaine-ai/docs-model"
import { checks, evaluate } from "./checks"
import { compare, packets, questions, scorePage } from "./run"
import sources from "./sources.json"

function block(id: string, type: DocBlock["type"], value = "", props: DocBlock["props"] = {}): DocBlock {
  return { id, type, props, text: [{ insert: value }], children: [] }
}

function page(children: DocBlock[], title = "Print Desk"): DocDocument {
  const root = block("root", "paragraph")
  root.children = children.map(b => b.id)
  return { id: "doc-test", schemaVersion: 1, title, root: root.id,
    blocks: Object.fromEntries([root, ...children].reverse().map(b => [b.id, b])) }
}

const table = (labels: string[]) => block("table", "structured-table", "", {
  columns: ["Field", "Meaning"], rows: labels.map(label => [[{ insert: label, attributes: { bold: true } }], "Meaning"]),
})

test("every source has a unique writer packet with no answer key or reader question", () => {
  expect(Object.keys(checks).sort()).toEqual(packets.map(p => p.id).sort())
  expect(new Set(packets.map(p => p.id)).size).toBe(packets.length)
  expect(new Set(packets.map(p => p.sourceHash)).size).toBe(packets.length)
  for (const [i, packet] of packets.entries()) {
    expect(Object.keys(packet).sort()).toEqual(["id", "input", "sourceHash"])
    expect(packet.input).toBe("Title: " + sources[i].title + "\nAudience: " + sources[i].reader + "\n\nSource:\n" + sources[i].source)
    expect(packet.input).not.toContain(sources[i].question)
    expect(questions[i]).toEqual({ id: packet.id, question: sources[i].question })
    expect(sources[i].answers).toHaveLength(3)
    for (const answer of sources[i].answers) expect(answer.trim()).not.toBe("")
    for (const rule of Object.values(checks[packet.id])) {
      if ("code" in rule) expect(sources[i].source).toContain(rule.code)
      if ("button" in rule && rule.button) expect(sources[i].source).toContain(rule.button)
      if ("labels" in rule) for (const label of rule.labels) expect(sources[i].source).toContain(label)
    }
  }
})

describe("evidence is local to the relevant blocks", () => {
  test("each adjacent outcome owns its own pair of nonempty bullets", () => {
    const [open, closed, pine, boards, water, rail] = ["open", "closed", "pine", "boards", "water", "rail"]
      .map(id => block(id, "list-item", id))
    const doc = page([open, closed, pine, boards, water, rail])
    doc.blocks.root.children = ["open", "closed"]
    open.children = ["pine", "boards"]
    closed.children = ["water", "rail"]
    const result = () => evaluate("trail-survey", doc)[0]
    expect(result().blocks).toEqual(["open", "pine", "boards", "closed", "water", "rail"])
    const other = block("other", "callout", "Other section")
    doc.blocks.other = other
    doc.blocks.root.children = ["open", "other"]
    other.children = ["closed"]
    expect(result().passed).toBe(false)
    other.children = []
    doc.blocks.root.children = ["open", "closed", "other"]
    open.props.ordered = true
    expect(result().passed).toBe(false)
    open.props = {}
    rail.props.checked = false
    expect(result().passed).toBe(false)
    rail.props = {}
    pine.text = [{ insert: " " }]
    expect(result().passed).toBe(false)
    pine.text = [{ insert: "pine" }]
    open.children.push("water")
    closed.children = ["rail"]
    expect(result().passed).toBe(false)
    doc.blocks.root.children = ["open", "pine", "boards", "closed", "water", "rail", "other"]
    open.children = []
    closed.children = []
    expect(result().passed).toBe(false)
  })

  test("both facts must be direct bullet children of the same callout", () => {
    const note = block("note", "callout", "Before reset", { tone: "warning" })
    const erase = block("erase", "list-item", "Originals are erased.")
    const cancel = block("cancel", "list-item", "Copies in progress stop.")
    const doc = page([note, erase, cancel])
    const result = () => evaluate("resetting-a-field-recorder", doc)[0]
    expect(result().passed).toBe(false)
    doc.blocks.root.children = ["note"]
    note.children = ["erase", "cancel"]
    expect(result().blocks).toEqual(["note", "erase", "cancel"])
    cancel.props.ordered = true
    expect(result().passed).toBe(false)
    cancel.props = {}
    cancel.text = [{ insert: " " }]
    expect(result().passed).toBe(false)
    cancel.text = [{ insert: "• Copies in progress stop." }]
    cancel.type = "paragraph"
    expect(result().passed).toBe(false)
    cancel.type = "list-item"
    note.children = ["erase"]
    erase.children = ["cancel"]
    expect(result().passed).toBe(false)
  })

  test("readers alone distinguish a shared framing step from a missed rejoin", () => {
    for (const value of ["Choose a frame for every order.", "Choose a frame only for orders with mats."]) {
      expect(evaluate("framing-counter", page([block("step", "paragraph", value)]))).toEqual([])
    }
  })

  test("bars preserve each exact count, including zero, in any order", () => {
    const passes = (values: number[], orientation = "horizontal") => {
      const chart = block("counts", "chart", "", {
        chartType: "bar", title: "Returns", summary: "Central had the most returns.", focal: "Central",
        data: { categories: ["West", "Central", "East", "North"], series: [{ name: "Books", values }], orientation },
      })
      return evaluate("book-returns", page([chart]))[0].passed
    }
    expect(passes([0, 152, 80, 37])).toBe(true)
    expect(passes([0, 152, 37, 80])).toBe(false)
    expect(passes([1, 152, 80, 37])).toBe(false)
    expect(passes([0, 152, 80, 37], "vertical")).toBe(false)
    expect(evaluate("book-returns", page([table(["Central", "East", "North", "West"])]))[0].passed).toBe(false)
  })

  test("the first command can be inline or a code block", () => {
    const h = block("symptom", "heading", "Missing job")
    const cmd = block("cmd", "code", "desk inbox")
    const passes = (b: DocBlock[]) => evaluate("print-desk", page(b))[0].passed
    expect(passes([h, cmd])).toBe(true)
    expect(passes([h, block("intro", "paragraph", "Check the desk."), cmd])).toBe(false)
    const inline = block("instruction", "paragraph")
    inline.text = [{ insert: "Run " }, { insert: "desk inbox", attributes: { code: true } }]
    expect(passes([h, inline])).toBe(true)
    inline.text.unshift({ insert: "desk supply", attributes: { code: true } })
    expect(passes([h, inline])).toBe(false)
  })

  test("nested expressions must keep the exact heading and expression under one parent", () => {
    const h = block("title", "heading", "Call me")
    const line = block("why", "paragraph", "Request a call.")
    const code = block("code", "code", "contact == 'phone'")
    const step = block("step", "list-item")
    const doc = page([step, h, line, code])
    doc.blocks.root.children = [step.id]
    step.children = [h.id, line.id, code.id]
    const result = () => evaluate("garden-center-orders", doc)[0]
    expect(result().blocks).toEqual(["title", "why", "code"])
    h.text = [{ insert: "Text me" }]
    expect(result().passed).toBe(false)
    h.text = [{ insert: "Call me" }]
    code.text = [{ insert: "contact == 'phone' # comment" }]
    expect(result().passed).toBe(false)
    code.text = [{ insert: "contact == 'phone'" }]
    step.children.pop()
    doc.blocks.root.children.push(code.id)
    expect(result().passed).toBe(false)
  })

  test("separate rows in a single table, including rich cells", () => {
    const passes = (fields: string[]) => evaluate("tool-library-loans", page([table(fields)]))[1].passed
    expect(passes(["In use", "Saved"])).toBe(true)
    expect(passes(["In use", "In use", "Saved"])).toBe(false)
    expect(passes(["In use / Saved"])).toBe(false)
  })

  test("recovery statuses identify rows with two populated result columns", () => {
    const t = table(["Ready", "Picked up"])
    const passes = () => evaluate("garden-center-orders", page([t]))[3].passed
    expect(passes()).toBe(false)
    t.props.columns = ["Status", "Meaning", "Action"]
    t.props.rows = [["Ready", "Waiting", "Scan"], ["Picked up", "Recorded", "Hand over"]]
    expect(passes()).toBe(true)
    t.props.rows = [["Ready", "Waiting", "Scan"], ["Picked up", "Recorded", ""]]
    expect(passes()).toBe(false)
  })

  test("a heading must follow the info note below the procedure", () => {
    const steps = [block("step", "list-item", "Save.", { ordered: true }),
      block("note", "callout", "Stored only.", { tone: "info" }), block("check", "heading", "Check the limit")]
    expect(evaluate("ceramics-studio-bookings", page(steps))[0].passed).toBe(true)
    expect(evaluate("ceramics-studio-bookings", page(steps.reverse()))[0].passed).toBe(false)
  })

  test("require three bold bullet leads after the matching field table", () => {
    const t = table(["Boxes ordered", "Boxes packed"])
    const actions = ["fewer", "equal", "more"].map(id => {
      const item = block(id, "list-item")
      item.text = [{ insert: id, attributes: { bold: true } }, { insert: " next action" }]
      return item
    })
    const passes = (b: DocBlock[]) => evaluate("packing-bakery-orders", page(b))[1].passed
    expect(passes([t, ...actions])).toBe(true)
    expect(passes([t, block("stop", "heading", "Other task"), ...actions])).toBe(false)
    expect(passes([table(["Other", "Fields"]), ...actions])).toBe(false)
    expect(passes([t, block("diagram", "canvas")])).toBe(false)
    actions[1].props.ordered = true
    expect(passes([t, ...actions])).toBe(false)
    actions[1].props = {}
    actions[1].text = [{ insert: "No emphasis" }]
    expect(passes([t, ...actions])).toBe(false)
  })
})

const run = { label: "trial", model: "model-a", effort: "high", guide: "a".repeat(64),
  instructions: "b".repeat(64), revision: "123", settings: "two repairs" }
const first = packets[0]
const data = { sourceHash: first.sourceHash, doc: page([block("h", "heading", "A symptom")]) }

test("incomplete or mismatched exports never count as a writing result", () => {
  expect(() => scorePage(first.id, { ...data, sourceHash: "0".repeat(64) })).toThrow("source mismatch")
  expect(() => scorePage(first.id, { ...data, doc: page([]) })).toThrow("empty")
  expect(() => scorePage(first.id, { ...data, doc: null })).toThrow("invalid document")
  expect(() => scorePage(first.id, { ...data, doc: page([block("h", "heading", "", { level: 20 })]) })).toThrow()
})

test("compare only like inputs and surface both directions even when totals tie", () => {
  const sample = (command: string) => scorePage(first.id, { ...data,
    doc: page([block("h", "heading", "Check"), block("c", "code", command)]) })
  const old = [sample("desk supply")]
  const next = [sample("desk inbox")]
  const b = { ...run, model: "model-b" }
  const result = compare(run, b, old, next)
  expect(result.axis).toBe("model")
  expect(result.newlyPassing).toEqual(["print-desk/inbox-first"])
  expect(result.newlyFailing).toEqual(["print-desk/supply-first"])
  expect(() => compare(run, b, old, [])).toThrow("sources")
  expect(() => compare(run, { ...b, effort: "low" }, old, next)).toThrow("effort")
  expect(() => compare(run, { ...b, guide: "e".repeat(64) }, old, next)).toThrow("both changed")
})

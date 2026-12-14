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

function scoreBlock(id: string, item: DocBlock) {
  const index = packets.findIndex(packet => packet.id === id)
  return scorePage(id, { sourceHash: packets[index].sourceHash, doc: page([item], sources[index].title) }).results[0]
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

  test("the callout can contain or immediately precede both facts", () => {
    const note = block("note", "callout", "Before reset", { tone: "warning" })
    const erase = block("erase", "list-item", "Originals are erased.")
    const cancel = block("cancel", "list-item", "Copies in progress stop.")
    const doc = page([note, erase, cancel])
    const result = () => evaluate("resetting-a-field-recorder", doc)[0]
    expect(result().blocks).toEqual(["note", "erase", "cancel"])
    const gap = block("gap", "heading", "Next step")
    doc.blocks.gap = gap
    for (const children of [["note", "gap", "erase", "cancel"], ["note", "erase", "gap", "cancel"],
      ["erase", "cancel", "note", "gap"]]) {
      doc.blocks.root.children = children
      expect(result().passed).toBe(false)
    }
    gap.type = "paragraph"
    doc.blocks.root.children = ["note", "gap", "erase", "cancel"]
    expect(result().passed).toBe(false)
    doc.blocks.root.children = ["note", "cancel"]
    note.children = ["erase"]
    expect(result().passed).toBe(false)
    note.children = []
    doc.blocks.root.children = ["note", "erase", "cancel"]
    erase.props.checked = false
    expect(result().passed).toBe(false)
    erase.props = {}
    cancel.props.ordered = true
    expect(result().passed).toBe(false)
    cancel.props = {}
    erase.text = [{ insert: " " }]
    expect(result().passed).toBe(false)
    erase.text = [{ insert: "Originals are erased." }]
    doc.blocks.root.children = ["note"]
    gap.type = "heading"
    note.children = ["gap", "erase", "cancel"]
    expect(result().passed).toBe(false)
    note.children = ["erase", "gap", "cancel"]
    expect(result().passed).toBe(false)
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

  test("role and control labels determine each permission in either orientation", () => {
    const rows = [["Steward", "No", "Yes", "No"], ["Coach", "No", "Yes", "Yes"], ["Referee", "Yes", "No", "Yes"]]
    const t = block("access", "structured-table", "", { columns: ["Role", "Buzzer", "Lights", "Clock"], rows })
    const result = () => evaluate("rink-controls", page([t]))[0]
    expect(scoreBlock("rink-controls", t).blocks).toEqual(["access"])
    t.props.rows = [rows[0], ["Coach", "Yes", "Yes", "No"], rows[2]]
    expect(result().passed).toBe(false)
    t.props.rows = [...rows, rows[0]]
    expect(result().passed).toBe(false)
    t.props.rows = rows.slice(1)
    expect(result().passed).toBe(false)
    t.props.columns = ["Control", "Referee", "Coach", "Steward"]
    t.props.rows = [["Clock", "Yes", "Yes", "No"], ["Lights", "No", "Yes", "Yes"], ["Buzzer", "Yes", "No", "No"]]
    expect(result().passed).toBe(true)
    t.props.columns = ["Control", "Referee", "Steward", "Coach"]
    expect(result().passed).toBe(false)
  })

  test("shared units belong to the measurement headers and values to the correct spool", () => {
    const mass = [{ insert: "Mass", attributes: { bold: true } }, { insert: " (g)" }]
    const columns = ["Spool", mass, "Width (mm)"]
    const rows = [["M7", "215", "90"], ["S4", "255", "80"], ["K2", "230", "85"]]
    const t = block("spools", "structured-table", "", { columns, rows })
    const result = () => evaluate("loom-spools", page([t]))[0]
    expect(scoreBlock("loom-spools", t).blocks).toEqual(["spools"])
    for (const headers of [["Spool", "Mass", "Width"], ["Spool", "Mass (mm)", "Width (g)"],
      ["Spool", "Width (mm)", "Mass (g)"], [...columns, "Mass (g)"]]) {
      t.props.columns = headers
      expect(result().passed).toBe(false)
    }
    t.props.columns = columns
    t.props.rows = rows.map(([id, g, mm]) => [id, g + " g", mm + " mm"])
    expect(result().passed).toBe(false)
    t.props.rows = [["M7", "255", "90"], ["S4", "215", "80"], rows[2]]
    expect(result().passed).toBe(false)
  })

  test("the scatter label, focal ID and coordinates must identify the same flight", () => {
    const flight = { id: "star", x: 90, y: 95, label: "A5 (90 cm, 95 cm)" }
    const others = [[100, 265], [70, 190], [50, 140], [80, 215], [60, 165]]
      .map(([x, y], i) => ({ id: "p" + i, x, y }))
    const chart = block("flights", "chart", "", {
      chartType: "scatter", title: "Distances", summary: "A5 flew 95 cm.", focal: "star",
      x: { label: "Release height" }, y: { label: "Distance" }, data: { points: [...others, flight] },
    })
    const result = () => evaluate("glider-trials", page([chart]))[0]
    expect(scoreBlock("glider-trials", chart).blocks).toEqual(["flights"])
    chart.props.focal = "p1"
    expect(result().passed).toBe(false)
    chart.props.focal = "star"
    chart.props.data = { points: [...others, { ...flight, label: "90 cm, 95 cm" }] }
    expect(result().passed).toBe(true)
    chart.props.summary = "One flight fell short."
    expect(result().passed).toBe(false)
    chart.props.summary = "A5 flew 95 cm."
    for (const points of [
      ...["", "A5", "A4 (90 cm, 95 cm)", "A5 90 cm", "90, 95", "95 cm, 90 cm", "190 cm, 95 cm"]
        .map(label => [...others, { ...flight, label }]),
      [...others, { ...flight, x: 95, y: 90 }], [...others.slice(1), flight],
      [{ ...flight, x: 100, y: 265 }, ...others.slice(1), { id: "p0", x: 90, y: 95 }],
      [{ ...others[0], label: "A5" }, ...others.slice(1), flight],
    ]) {
      chart.props.data = { points }
      expect(result().passed).toBe(false)
    }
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

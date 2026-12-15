import { describe, expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { DocBlock, DocDocument } from "@codecaine-ai/docs-model"
import { checks, evaluate, exchanges } from "./checks"
import { compare, gradeReaders, packets, questions, scorePage, sources } from "./run"
import development from "./sources.json"
import transfer from "./reader-sources.json"

function block(id: string, type: DocBlock["type"], value = "", props: DocBlock["props"] = {}): DocBlock {
  return { id, type, props, text: [{ insert: value }], children: [] }
}

function page(children: DocBlock[], title = "Print Desk"): DocDocument {
  const root = block("root", "paragraph")
  root.children = children.map(b => b.id)
  return { id: "doc-test", schemaVersion: 1, title, root: root.id,
    blocks: Object.fromEntries([root, ...children].reverse().map(b => [b.id, b])) }
}

function scoreBlock(id: string, ...items: DocBlock[]) {
  const index = packets.findIndex(packet => packet.id === id)
  return scorePage(id, { sourceHash: packets[index].sourceHash, doc: page(items, sources[index].title) }).results[0]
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
      if (rule.kind === "exchanges") {
        // Each exchange is one paragraph of the source log. The rule keeps the log order.
        const log = rule.pairs.map(({ request, response }) => request + "\n" + response)
        expect(sources[i].source.split("\n\n").filter(part => log.includes(part))).toEqual(log)
      }
      if (rule.kind === "field-label") expect(sources[i].source).toContain(rule.label)
      if (rule.kind === "file-tree") for (const path of rule.paths) expect(sources[i].source).toContain(path)
      if (rule.kind === "quantity") expect(sources[i].source).toContain(rule.value + " " + rule.unit)
      if (rule.kind === "ini-diff") {
        expect(sources[i].source).toContain(rule.section + "\n" + rule.before)
        expect(sources[i].source).toContain(rule.after)
      }
      if ("button" in rule && rule.button) expect(sources[i].source).toContain(rule.button)
      if (rule.kind === "board") {
        const names = rule.expect === "relation" ? rule.ends.flatMap(end => [end.record + "." + end.field])
          : rule.expect === "join" ? [rule.via, ...rule.outer] : rule.expect === "route" ? rule.states
          : rule.expect === "terminal" ? [rule.from, rule.state]
          : rule.expect === "guard" ? [rule.from, rule.to, rule.guard] : [rule.from, rule.to, rule.via]
        for (const name of names) expect(sources[i].source).toContain(name)
        // The count marks are the answer. The writer gets the facts in words only.
        expect(packet.input).not.toMatch(/\d\.\.[\d*]/)
      }
      if ("labels" in rule) for (const label of rule.labels) expect(sources[i].source).toContain(label)
    }
  }
})

test("routine runs keep transfer subjects separate and leave those results to readers", () => {
  const input = (...args: string[]) => {
    const result = Bun.spawnSync([process.execPath, join(import.meta.dir, "run.ts"), "packets", ...args])
    expect(result.exitCode).toBe(0)
    return JSON.parse(result.stdout.toString()).map(({ id }: { id: string }) => id)
  }
  expect(input()).toEqual(development.map(s => s.id))
  expect(input("--transfer")).toEqual(transfer.map(s => s.id))
  for (const { id } of transfer) expect(checks[id]).toEqual({})
})

describe("evidence is local to the relevant blocks", () => {
  test("each request keeps its exact reply, grouped by tank or by direction", () => {
    const [a, b, c] = ["a", "b", "c"].map(id => block(id, "heading", id.toUpperCase(), { level: 2 }))
    const requests = ["GET /tanks/kelp", "GET /tanks/reef", "GET /tanks/brook"]
    const replies = ['{"celsius":16}', '{"celsius":26}', '{"celsius":12}']
    const q = requests.map((line, i) => block("q" + i, "code", line))
    const r = replies.map((line, i) => block("r" + i, "code", line))
    const allQ = block("allQ", "code", requests.join("\n"))
    const allR = block("allR", "code", replies.join("\n"))
    const log = block("log", "code", requests.map((line, i) => line + "\n" + replies[i]).join("\n\n") + "\n")
    const score = (...blocks: DocBlock[]) => scoreBlock("aquarium-readings", ...blocks)
    // The same three facts in each layout: kelp 16, reef 26 and brook 12.
    expect(score(a, allQ, b, allR).blocks).toEqual(["allQ", "allR"])
    expect(score(a, q[2], q[0], q[1], b, r[2], r[0], r[1]).blocks).toEqual(["q2", "q0", "q1", "r2", "r0", "r1"])
    expect(score(a, q[0], r[0], b, q[1], r[1], c, q[2], r[2]).blocks).toEqual(["q0", "r0", "q1", "r1", "q2", "r2"])
    for (const blocks of [
      [a, ...q, b, allR], [allQ, allR], [allQ, block("gap", "paragraph", "Replies, in request order."), allR],
      [q[1], r[1], q[0], r[0], q[2], r[2]], [log], [a, q[1], r[1], b, q[0], q[2], c, r[0], r[2]],
      // A code block with no line of the log is another example.
      [block("setup", "code", "export TANK=kelp"), allQ, allR],
    ]) expect(score(...blocks).passed).toBe(true)
    for (const blocks of [
      // A reply sits with the wrong request.
      [a, allQ, b, r[1], r[0], r[2]], [q[0], r[1], q[1], r[0], q[2], r[2]],
      // A reply, a request or a whole exchange is missing.
      [a, allQ, b, r[0], r[1]], [a, q[0], q[1], b, allR], [q[0], r[0], q[1], r[1]],
      // A reply, a request or a whole exchange appears twice.
      [a, allQ, b, allR, r[0]], [q[0], a, allQ, b, allR], [log, q[0], r[0]],
      [a, allQ, b, block("dup", "code", [replies[0], replies[0], replies[2]].join("\n"))],
      // One request has two different replies.
      [log, q[0], r[1]],
      // A reply loses a character, or its block gains a line that the log never had.
      [a, allQ, b, block("partial", "code", replies.join("\n").slice(0, -1))],
      [a, allQ, b, block("noted", "code", replies.join("\n") + "\n# coldest last")],
      // A reply comes before its request, or a heading separates the two.
      [r[0], q[0], q[1], r[1], q[2], r[2]], [a, q[0], r[0], q[1], b, r[1], q[2], r[2]],
    ]) expect(score(...blocks).passed).toBe(false)
    // A request and its reply connect only under one parent.
    const item = block("item", "list-item", "Other")
    const doc = page([a, b, allQ, allR, item, ...q, ...r])
    const nest = (root: string[], children: string[]) => {
      doc.blocks.root.children = root
      item.children = children
      return evaluate("aquarium-readings", doc)[0].passed
    }
    expect(nest(["item", "q1", "r1", "q2", "r2"], ["q0", "r0"])).toBe(true)
    expect(nest(["a", "allQ", "item"], ["b", "allR"])).toBe(false)
    expect(nest(["a", "allQ", "b", "allR", "item"], ["q0"])).toBe(false)
  })

  test("a retried request keeps the refusal before the reply to the second try", () => {
    const lift = (bridge: string) => "POST /bridges/" + bridge + "/lifts"
    const opened = "201 Created\nlift C-31 opens 09:10"
    const refused = '409 Conflict\n{\n  "error": "span_closing",\n  "retry_after_s": 40\n}'
    const retried = "201 Created\nlift P-12 opens 09:14"
    const sent = [
      { request: lift("curlew"), response: opened },
      { request: lift("plover"), response: refused },
      { request: lift("plover"), response: retried },
    ]
    const code = (id: string, ...parts: string[]) => block(id, "code", parts.join("\n\n"))
    const h = (id: string) => block(id, "heading", id, { level: 2 })
    const [curlew, plover, again] = [code("curlew", lift("curlew")), code("plover", lift("plover")), code("again", lift("plover"))]
    const [ok, no, yes] = [code("ok", opened), code("no", refused), code("yes", retried)]
    const asked = code("asked", lift("curlew"), lift("plover"), lift("plover"))
    const shows = (...blocks: DocBlock[]) => exchanges(page(blocks), sent)?.map(found => found.id)
    expect(shows(h("first"), curlew, ok, h("refused"), plover, no, h("second"), again, yes))
      .toEqual(["curlew", "ok", "plover", "no", "again", "yes"])
    expect(shows(h("requests"), asked, h("replies"), code("answered", opened, refused, retried))).toEqual(["asked", "answered"])
    expect(shows(code("log", ...sent.map(entry => entry.request + "\n" + entry.response)))).toEqual(["log"])
    // The page shows the repeated request once, with both replies in order below it.
    expect(shows(curlew, ok, plover, no, yes)).toEqual(["curlew", "ok", "plover", "no", "yes"])
    // A bare status line never claims the first line of a longer reply.
    const twice = [{ request: lift("plover"), response: "409 Conflict" }, { request: lift("plover"), response: refused }]
    expect(exchanges(page([plover, code("both", "409 Conflict", refused)]), twice)?.map(found => found.id)).toEqual(["plover", "both"])
    for (const blocks of [
      // The second try appears to fail: the two replies to one request exchange places.
      [curlew, ok, plover, yes, again, no], [asked, ok, yes, no], [curlew, ok, plover, yes, no],
      // The refusal sits with the bridge that opened.
      [asked, no, ok, yes], [curlew, no, plover, ok, again, yes],
      // The retry, or the refusal that caused it, is missing.
      [curlew, ok, plover, no], [curlew, ok, plover, yes],
      // The refusal has another wait, or the same data on one line.
      [curlew, ok, plover, code("wait", refused.replace("40", "45")), again, yes],
      [curlew, ok, plover, code("flat", '409 Conflict\n{"error":"span_closing","retry_after_s":40}'), again, yes],
      // Two requests cannot share three replies, and a heading cuts the second reply from its request.
      [code("once", lift("curlew"), lift("plover")), ok, no, yes], [curlew, ok, plover, no, h("later"), yes],
    ]) expect(shows(...blocks)).toBeUndefined()
    // Each try sits in its own step. The steps keep the order of the log.
    const steps = ["one", "two"].map(id => block(id, "list-item", id, { ordered: true }))
    const doc = page([curlew, ok, ...steps, plover, no, again, yes])
    doc.blocks.root.children = ["curlew", "ok", "one", "two"]
    steps[0].children = ["plover", "no"]
    steps[1].children = ["again", "yes"]
    expect(exchanges(doc, sent)?.map(found => found.id)).toEqual(["curlew", "ok", "plover", "no", "again", "yes"])
    steps[0].children = ["again", "yes"]
    steps[1].children = ["plover", "no"]
    expect(exchanges(doc, sent)).toBeUndefined()
  })

  test("the bridge log keeps the refusal with the correct bridge and before its retry", () => {
    const id = "bridge-lifts"
    const [, opened, refused, retried] = sources.find(task => task.id === id)!.source.split("\n\n")
    const score = (...parts: string[]) => scoreBlock(id, block("log", "code", parts.join("\n\n"), { language: "text" }))
    expect(score(opened, refused, retried)).toMatchObject({ measure: "source", passed: true, blocks: ["log"] })
    expect(score(opened, retried, refused).passed).toBe(false)
    expect(score(opened, refused.replace("plover", "curlew"), retried).passed).toBe(false)
    expect(score(opened, refused.replace("40", "45"), retried).passed).toBe(false)
  })

  test("an exact quantity can appear in a title, body, step or table cell", () => {
    const score = (title: string, tone = "warning") => scoreBlock("lemonade-dispenser",
      block("limit", "callout", "Keep the excess in the cooler.", { title, tone }))
    expect(score("Fill to 24 L.").blocks).toEqual(["limit"])
    expect(score("24\u00a0L maximum").passed).toBe(true)
    expect(score("24 L", "info").passed).toBe(true)
    expect(scoreBlock("lemonade-dispenser", block("body", "callout", "Maximum 24 L")).passed).toBe(true)
    expect(scoreBlock("lemonade-dispenser", block("step", "list-item", "Use at most 24 L.")).passed).toBe(true)
    expect(scoreBlock("lemonade-dispenser", table(["24 L"])).passed).toBe(true)
    for (const title of ["Limit", "24", "24 kg", "24 Liters", "24 L/min", "124 L", "024 L", "240 L",
      "1.24 L", "0,24 L", "24.5 L", "-24 L", "−24 L", "1/24 L", "A24 L"]) {
      expect(score(title).passed).toBe(false)
    }
  })

  test("readers judge whether the cello exception stays with the usual loan period", () => {
    for (const value of ["Cello, 21 days (7 for summer students).", "Cello, 21 days."]) {
      expect(scoreBlock("instrument-loans", block("loan", "paragraph", value))).toBeUndefined()
    }
  })

  test("three adjacent ordered steps share a parent, with results left to the reader", () => {
    const [start, load, press] = ["New batch", "Load apples", "Start press"]
      .map((label, i) => block("step" + i, "list-item", label, { ordered: true }))
    const score = (...items: DocBlock[]) => scoreBlock("press-startup", ...items)
    expect(score(start, load, press).blocks).toEqual(["step0", "step1", "step2"])
    expect(score(start, press).passed).toBe(false)
    const result = block("result", "paragraph", "The panel shows 20 kg.")
    expect(score(start, load, result, press).passed).toBe(false)
    const doc = page([start, load, press, result])
    doc.blocks.root.children = [start.id, load.id, press.id]
    load.children = [result.id]
    expect(evaluate("press-startup", doc)[0].passed).toBe(true)
    doc.blocks.root.children = [start.id, load.id]
    load.children = [result.id, press.id]
    expect(evaluate("press-startup", doc)[0].passed).toBe(false)
    load.children = []
    for (const props of [{}, { ordered: false }, { ordered: true, checked: false }]) {
      load.props = props
      expect(evaluate("press-startup", page([start, load, press]))[0].passed).toBe(false)
    }
    expect(score(start, block("blank", "list-item", " ", { ordered: true }), press).passed).toBe(false)
  })

  test("one native tree preserves both turn lists and the streetlight path", () => {
    const tree = (id: string, ...paths: string[]) => block(id, "file-tree", "", { entries: paths.map(path => ({ path })) })
    const day = "day/turns.csv"
    const night = "night/turns.csv"
    const lamps = "night/lamps.csv"
    const score = (...items: DocBlock[]) => scoreBlock("route-files", ...items)
    expect(score(tree("files", lamps, night, day)).blocks).toEqual(["files"])
    expect(score(tree("day", day), tree("night", night, lamps)).passed).toBe(false)
    for (const paths of [[day, night], [day, day, lamps], [day, night, "day/lamps.csv"], ["turns.csv", night, lamps]]) {
      expect(score(tree("files", ...paths)).passed).toBe(false)
    }
    expect(score(block("paths", "code", [day, night, lamps].join("\n"))).passed).toBe(false)
  })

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

  test("only readers judge how the honey counter page presents the rule", () => {
    const task = block("task", "heading", "Calculate the sale weight")
    const rule = block("rule", "paragraph", "Subtract the tare (empty jar weight without the lid) from the filled weight.")
    const example = block("example", "paragraph", "For example, 620 g minus 180 g gives 440 g.")
    expect(evaluate("honey-counter", page([task, rule, example]))).toEqual([])
    expect(evaluate("honey-counter", page([example, rule]))).toEqual([])
  })

  test("a compact alert keeps the rule in the body or a single child", () => {
    const alert = block("alert", "callout", "", { title: "Keep butterflies inside", tone: "warning" })
    const rule = block("rule", "list-item", "Wait for the inner door to close before opening the outer door.")
    const doc = page([alert, rule])
    const result = () => evaluate("butterfly-house", doc)[0]
    expect(result().passed).toBe(false)
    doc.blocks.root.children = ["alert"]
    alert.text = rule.text
    expect(result().blocks).toEqual(["alert"])
    alert.text = []
    alert.children = ["rule"]
    rule.type = "paragraph"
    expect(result().blocks).toEqual(["alert", "rule"])
    rule.type = "list-item"
    expect(result().blocks).toEqual(["alert", "rule"])
    alert.props.title = " "
    expect(result().passed).toBe(false)
    alert.props.title = "Keep butterflies inside"
    alert.text = [{ insert: "An extra paragraph." }]
    expect(result().passed).toBe(false)
    alert.text = []
    for (const props of [{ ordered: true }, { checked: false }]) {
      rule.props = props
      expect(result().passed).toBe(false)
    }
    rule.props = {}
    doc.blocks.extra = block("extra", "list-item", "More details.")
    alert.children.push("extra")
    expect(result().passed).toBe(false)
    alert.children = ["rule"]
    rule.children = ["extra"]
    expect(result().passed).toBe(false)
    rule.children = []
    rule.text = [{ insert: " " }]
    expect(result().passed).toBe(false)
  })

  test("output fidelity and the note on the affected range are separate observations", () => {
    const id = "archive-intake"
    const { sourceHash } = packets.find(p => p.id === id)!
    const { title, source } = sources.find(s => s.id === id)!
    const receipt = source.split("\n\n")[1]
    const score = (lines: string[], value = receipt) => {
      const annotations = lines.map(lines => ({ lines, note: "One inspection." }))
      const doc = page([block("log", "code", value, { language: "text", annotations })], title)
      return scorePage(id, { sourceHash, doc }).results.map(result => result.passed)
    }
    for (const span of ["3-5", "3,4,5", "3 – 5"]) expect(score([span])).toEqual([true, true])
    for (const spans of [[], ["3-4"], ["2-5"], ["3,5"], ["3-5,7"], ["4", "3-5"]]) {
      expect(score(spans)).toEqual([false, true])
    }
    expect(score(["3-5"], receipt.replace("bin=3 seal-open", "bin=3 ok"))).toEqual([false, false])
    expect(score(["3-5"], receipt + "\n# hold")).toEqual([false, false])
  })

  test("the rain note belongs on the second line of the intact display", () => {
    const display = "station=R07\nrain_mm=--\ntime=06:30"
    const note = "No measurement arrived."
    const output = block("display", "code", display, { language: "text", annotations: [{ lines: "2", note }] })
    expect(scoreBlock("rain-gauge", output).blocks).toEqual(["display"])
    for (const value of ["station=R7\nrain_mm=--\ntime=06:30", "station=R07\nrain_mm=0.0\ntime=06:30",
      "station=R07\nrain_mm=--", "time=06:30\nrain_mm=--\nstation=R07", display + "\n" + note]) {
      expect(scoreBlock("rain-gauge", block("changed", "code", value, output.props)).passed).toBe(false)
    }
    for (const annotations of [[], [{ lines: "1", note }], [{ lines: "1-3", note }], [{ lines: "2", note: " " }]]) {
      const plain = block("plain", "code", display, { annotations })
      const other = block("other", "code", "a\nb", output.props)
      expect(evaluate("rain-gauge", page([plain, block("note", "paragraph", note), other]))[0].passed).toBe(false)
    }
  })

  test("only readers judge the kiosk instructions and definition", () => {
    for (const value of ["Move the photo inside the crop frame (the area that prints).", "Printing is possible."]) {
      expect(evaluate("photo-kiosk", page([block("step", "paragraph", value)]))).toEqual([])
    }
  })

  test("one diff changes only the lobby interval", () => {
    const edit = " [lobby]\n-seconds=8\n+seconds=12"
    const score = (value: string) => scoreBlock("gallery-slides", block("edit", "code", value, { language: "diff" }))
    expect(score(edit).blocks).toEqual(["edit"])
    expect(score("--- a/screens.ini\n+++ b/screens.ini\n@@ -1,2 +1,2 @@\n" + edit + "\n").passed).toBe(true)
    for (const value of [edit.replace("lobby", "cafe"), edit.replace("[lobby]", "[lobby]\n [cafe]"),
      edit.slice(edit.indexOf("-")), edit.replace("8", "9"), edit.replace("12", "10"),
      "[lobby]\nseconds=12", "[lobby]\n+seconds=12\n-seconds=8", edit + "\n-speed=1\n+speed=2",
      edit + "\n [cafe]\n-seconds=8\n+seconds=12"]) {
      expect(score(value).passed).toBe(false)
    }
    expect(evaluate("gallery-slides", page([block("copy", "paragraph", edit)]))[0].passed).toBe(false)
  })

  test("a comment belongs to a calculation in the complete shuttle program", () => {
    const scans = "const scans = [21, 34, 21, 56, 72, 85];"
    const count = "const riders = new Set(scans).size;"
    const vans = "const vans = Math.ceil(riders / 4);"
    const print = "console.log(vans);"
    const note = "// Count each badge once."
    const score = (...lines: string[]) => scoreBlock("shuttle-count",
      block("script", "code", lines.join("\n"), { language: "javascript" }))
    expect(score(scans, note, count, vans, print).blocks).toEqual(["script"])
    expect(score(scans, count, vans + " // A partial load needs another van.", print).passed).toBe(true)
    expect(score(scans, count + " /* Count each badge once. */", vans, print).passed).toBe(true)
    for (const lines of [[scans, count, vans, print], [note, scans, count, vans, print],
      [scans, note, "", count, vans, print], [scans, count, vans, note, print],
      [scans, count + " //  ", vans, print], [scans, note, vans, count, print],
      [scans, note, count, vans], [scans, note, count, vans.replace("4", "5"), print],
      [scans, note, count, vans, print, "extra();"], [scans, note, count + " /* ok */ extra(); /* */", vans, print]]) {
      expect(score(...lines).passed).toBe(false)
    }
  })

  test("bars preserve each exact count, including zero, in any order and direction", () => {
    const branches = ["West", "Central", "East", "North"]
    const returns = [0, 152, 80, 37]
    const books = (values: number[]) => ({ name: "Books", values })
    // An unset direction draws vertical bars.
    for (const direction of [{}, { orientation: "vertical" }, { orientation: "horizontal" }]) {
      const score = (categories: string[], ...series: { name: string; values: number[] }[]) => scoreBlock("book-returns",
        block("counts", "chart", "", { chartType: "bar", title: "Returns", summary: "Central had the most returns.",
          focal: "Central", data: { categories, series, ...direction } }))
      expect(score(branches, books(returns)).blocks).toEqual(["counts"])
      expect(score(["Central", "North", "West", "East"], books([152, 37, 0, 80])).passed).toBe(true)
      for (const [categories, values] of [
        // East and North exchange counts, and West loses its zero.
        [branches, [0, 152, 37, 80]], [branches, [1, 152, 80, 37]],
        // West has no bar, a fifth branch has one, and West has two bars with two counts.
        [branches.slice(1), returns.slice(1)], [[...branches, "South"], [...returns, 9]], [[...branches, "West"], [...returns, 5]],
      ] as const) expect(score([...categories], books([...values])).passed).toBe(false)
      // A second series gives each branch two numbers.
      expect(score(branches, books(returns), { name: "Renewals", values: [4, 9, 2, 1] }).passed).toBe(false)
    }
    expect(evaluate("book-returns", page([table(["Central", "East", "North", "West"])]))[0].passed).toBe(false)
  })

  test("a lookup table can carry the same counts without a chart", () => {
    const rows = [["West", "0"], ["Central", "152"], ["North", "37"], ["East", "80"]]
    const score = (rows: string[][], columns = ["Branch", "Books"]) =>
      scoreBlock("book-returns", block("totals", "structured-table", "", { columns, rows }))
    expect(score(rows)).toMatchObject({ passed: true, measure: "source", blocks: ["totals"] })
    expect(score(rows.map(([label, value]) => [value, label]), ["Books", "Branch"]).passed).toBe(true)
    for (const wrong of [["West", ""], ["West", "1"], ["East", "0"], ["0", "West"]]) {
      expect(score([wrong, ...rows.slice(1)]).passed).toBe(false)
    }
    expect(score([...rows, ["West", "12"]]).passed).toBe(false)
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

  test("an expression belongs with its control label under one parent", () => {
    const h = block("title", "heading", "Call me")
    const line = block("why", "paragraph", "Request a call.")
    const code = block("code", "code", "contact == 'phone'")
    const step = block("step", "list-item")
    const doc = page([step, h, line, code])
    doc.blocks.root.children = [step.id]
    step.children = [h.id, line.id, code.id]
    const result = () => evaluate("garden-center-orders", doc)[0]
    expect(result().blocks).toEqual(["title", "why", "code"])
    step.children = [h.id, code.id]
    expect(result().blocks).toEqual(["title", "code"])
    line.text = [{ insert: "Use Call me for phone orders." }]
    step.children = [line.id, code.id]
    expect(result().blocks).toEqual(["why", "code"])
    step.children = [h.id, line.id, code.id]
    line.text = [{ insert: "Use Call messages for phone orders." }]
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

  test("recovery statuses can combine or separate the result and action", () => {
    const t = table(["Ready", "Picked up"])
    const passes = () => evaluate("garden-center-orders", page([t]))[3].passed
    expect(passes()).toBe(true)
    t.props.columns = ["Status", "Meaning", "Action"]
    t.props.rows = [["Ready", "Waiting", "Scan"], ["Picked up", "Recorded", "Hand over"]]
    expect(passes()).toBe(true)
    t.props.rows = [["Ready", "Waiting", "Scan"], ["Picked up", "Recorded", ""]]
    expect(passes()).toBe(false)
  })

  test("an active setting needs the exact field name, independent of the page layout", () => {
    const steps = [block("step", "list-item", "Save.", { ordered: true }),
      block("note", "callout", "Stored only.", { tone: "info" }), block("check", "heading", "Check the limit")]
    const result = (...blocks: DocBlock[]) => evaluate("ceramics-studio-bookings", page(blocks))[0]
    expect(result(...steps).passed).toBe(false)
    for (const value of ["Read Current limits.", "Read Current-limit.", "Read Current limit_old."]) {
      expect(result(block("incorrect", "paragraph", value)).passed).toBe(false)
    }
    const line = block("line", "paragraph")
    line.text = [{ insert: "Read " }, { insert: "Current limit", attributes: { bold: true } }, { insert: "." }]
    expect(result(line).blocks).toEqual(["line"])
    expect(result(table(["Saved limit", "Current limit"])).blocks).toEqual(["table"])
  })

  test("three outcomes follow the matching field table regardless of emphasis", () => {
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
    expect(passes([t, ...actions])).toBe(true)
    actions[1].text = []
    expect(passes([t, ...actions])).toBe(false)
  })
})

const run = { label: "trial", model: "model-a", effort: "high", guide: "a".repeat(64),
  instructions: "b".repeat(64), revision: "123", settings: "two repairs" }
const first = packets[0]
const data = { sourceHash: first.sourceHash, doc: page([block("h", "heading", "A symptom")]) }

describe("a canvas case scores the board sidecar of its canvas block", () => {
  const box = { x: 0, y: 0, width: 200, height: 120 }
  const card = (id: string, text: string, ...fields: string[]) => ({
    id, type: "entity", text, geometry: box, rows: fields.map(name => ({ id: name, name })),
  })
  const shape = (text: string, type = "process") => ({ id: text.toLowerCase(), type, text, geometry: box })
  // An end is "object" or "object.row", as in the saved sidecar.
  const end = (ref: string) => {
    const [objectId, rowId] = ref.split(".")
    return rowId ? { objectId, rowId } : { objectId }
  }
  const wire = (id: string, from: string, to: string, extra: Record<string, unknown> = {}) => ({ id, from: end(from), to: end(to), ...extra })
  const counts = (from: string, to: string) => ({ cardinality: { from, to } })
  const board = (family: string, objects: unknown[], connections: unknown[]) => ({
    schemaVersion: 1, id: "board", mode: "diagram", family, objects, connections,
  })
  function score(id: string, sidecar?: unknown) {
    const index = packets.findIndex(packet => packet.id === id)
    const doc = page([block("diagram", "canvas", "", { src: "./assets/canvases/board.canvas.json" })], sources[index].title)
    return scorePage(id, { sourceHash: packets[index].sourceHash, doc, ...(sidecar ? { boards: { diagram: sidecar } } : {}) })
  }
  const failed = (id: string, sidecar?: unknown) => score(id, sidecar).results.filter(result => !result.passed)
    .map(result => result.id.slice(id.length + 1))

  test("each count stays on its own row, in either drawing direction and on a self-reference", () => {
    const records = [card("keeper", "Keeper", "id", "name", "trainer_id"),
      card("logbook", "Logbook", "id", "keeper_id", "year"), card("entry", "Entry", "id", "logbook_id", "note")]
    const owns = wire("owns", "logbook.keeper_id", "keeper.id", counts("0..*", "1"))
    const holds = wire("holds", "entry.logbook_id", "logbook.id", counts("1..*", "1"))
    const trains = wire("trains", "keeper.trainer_id", "keeper.id", counts("0..*", "0..1"))
    const draw = (wires: unknown[], objects: unknown[] = records, family = "data-model") =>
      failed("lighthouse-logbooks", board(family, objects, wires))
    expect(score("lighthouse-logbooks", board("data-model", records, [owns, holds, trains])).results.map(r => r.blocks))
      .toEqual([["diagram"], ["diagram"], ["diagram"]])
    expect(draw([wire("owns", "keeper.id", "logbook.keeper_id", counts("1", "0..*")), holds, trains])).toEqual([])
    const all = ["keeper-logbooks", "logbook-entries", "trainer"]
    for (const [wires, broken] of [
      // Counts on the wrong ends, the wrong row, and the card edge in place of a row.
      [[wire("owns", "logbook.keeper_id", "keeper.id", counts("1", "0..*")), holds, trains], ["keeper-logbooks"]],
      [[wire("owns", "logbook.year", "keeper.id", counts("0..*", "1")), holds, trains], ["keeper-logbooks"]],
      [[wire("owns", "logbook", "keeper", counts("0..*", "1")), holds, trains], ["keeper-logbooks"]],
      [[owns, { ...owns, id: "again" }, holds, trains], ["keeper-logbooks"]],
      [[owns, holds, wire("trains", "keeper.id", "keeper.trainer_id", counts("0..*", "0..1"))], ["trainer"]],
      [[owns, holds, wire("trains", "keeper.trainer_id", "keeper.id", counts("0..*", "many"))], ["trainer"]],
      [[owns, holds, wire("trains", "keeper.trainer_id", "entry.id", counts("0..*", "0..1"))], ["trainer"]],
      [[owns, holds], ["trainer"]],
    ] as const) expect(draw([...wires])).toEqual([...broken])
    expect(draw([owns, holds, trains], [{ ...records[0], collapsed: true }, ...records.slice(1)])).toEqual(["keeper-logbooks", "trainer"])
    expect(draw([owns, holds, trains], [...records, card("other", "Keeper", "id")])).toEqual(["keeper-logbooks", "trainer"])
    expect(draw([owns, holds, trains], records, "system-map")).toEqual(all)
    expect(failed("lighthouse-logbooks")).toEqual(all)
  })

  test("a join record carries both links and the two outer records never connect directly", () => {
    const records = [card("observer", "Observer", "id", "name"), card("species", "Species", "id", "common_name"),
      card("sighting", "Sighting", "id", "observer_id", "species_id", "tally")]
    const by = wire("by", "sighting.observer_id", "observer.id", counts("1..*", "1"))
    const of = wire("of", "sighting.species_id", "species.id", counts("0..*", "1"))
    const direct = wire("direct", "observer.id", "species.id", counts("0..*", "0..*"))
    const draw = (...wires: unknown[]) => failed("bird-count-sightings", board("data-model", records, wires))
    expect(draw(by, of)).toEqual([])
    expect(draw(by, of, direct)).toEqual(["join-record"])
    expect(draw(direct)).toEqual(["observer-link", "species-link", "join-record"])
    expect(draw(by)).toEqual(["species-link", "join-record"])
    // Each link keeps its own count: observers need a sighting, species do not.
    expect(draw({ ...by, ...counts("0..*", "1") }, { ...of, ...counts("1..*", "1") })).toEqual(["observer-link", "species-link"])
    expect(draw(by, wire("of", "sighting.observer_id", "species.id", counts("0..*", "1")))).toEqual(["species-link"])
  })

  test("transitions keep their direction, the guard, the way out of Hold and the final state", () => {
    const states = ["Idle", "Ready", "Countdown", "Hold", "Shown"].map(name => shape(name))
    const arc = (from: string, to: string, label: string, arrow?: string) =>
      wire(from + "-" + to, from, to, { label, ...(arrow ? { arrow } : {}) })
    const start = arc("ready", "countdown", "Start [stage clear]")
    const show = arc("countdown", "shown", "timer ends")
    const abort = arc("countdown", "hold", "Abort")
    const reset = arc("hold", "ready", "Reset")
    const keys = [arc("idle", "ready", "select cue"), arc("ready", "idle", "clear cue")]
    const draw = (wires: unknown[], objects: unknown[] = states, family = "state-machine") =>
      failed("stage-light-cue", board(family, objects, wires))
    expect(draw([...keys, start, show, abort, reset])).toEqual([])
    expect(draw([...keys, start, show, abort, arc("ready", "hold", "Reset", "back")])).toEqual([])
    expect(draw([...keys, start, show, abort, reset], [...states, { ...shape("Hold", "sticky"), id: "note" }])).toEqual([])
    for (const [wires, broken] of [
      [[start, show, abort, { ...reset, label: "Reset [stage clear]" }], ["guard"]],
      [[{ ...start, label: "Start" }, show, abort, { ...reset, label: "Reset [stage clear]" }], ["guard"]],
      [[{ ...start, label: "Start [stage is clear]" }, show, abort, reset], ["guard"]],
      [[{ ...start, label: "Start if stage clear" }, show, abort, reset], ["guard"]],
      [[arc("countdown", "ready", "Start [stage clear]"), show, abort, reset], ["guard", "no-shortcut"]],
      [[start, show, abort, arc("ready", "hold", "Reset")], ["recovery", "no-shortcut"]],
      [[start, show, { ...abort, arrow: "both" }, reset], ["recovery", "no-shortcut"]],
      [[start, show, abort, reset, arc("hold", "countdown", "Start")], ["no-shortcut"]],
      [[start, show, abort, reset, arc("hold", "idle", "clear cue"), arc("idle", "countdown", "Start")], ["no-shortcut"]],
      [[start, show, abort, reset, arc("shown", "idle", "repeat")], ["terminal"]],
      [[start, { ...show, arrow: "none" }, abort, reset], ["terminal"]],
      [[start, arc("hold", "shown", "timer ends"), abort, reset], ["terminal"]],
    ] as const) expect(draw([...keys, ...wires])).toEqual([...broken])
    expect(draw([...keys, start, show, abort, reset], [...states, { ...shape("Hold", "ellipse"), id: "second" }]))
      .toEqual(["recovery", "no-shortcut"])
    expect(draw([...keys, start, show, abort, reset], states, "flow")).toEqual(["guard", "recovery", "terminal", "no-shortcut"])
  })

  test("a board counts only when the export supplies it under its canvas block ID", () => {
    const sidecar = board("state-machine", [shape("Idle")], [])
    const index = packets.findIndex(packet => packet.id === "stage-light-cue")
    const doc = page([block("intro", "paragraph", "The panel."), block("diagram", "canvas", "", { src: "./assets/canvases/board.canvas.json" })],
      sources[index].title)
    const exported = (boards: Record<string, unknown>) => () => scorePage("stage-light-cue", { sourceHash: packets[index].sourceHash, doc, boards })
    expect(score("stage-light-cue").results.map(result => result.blocks)).toEqual([[], [], [], []])
    expect(exported({ intro: sidecar })).toThrow("canvas block")
    expect(exported({ missing: sidecar })).toThrow("canvas block")
    expect(exported({ diagram: { ...sidecar, objects: [{ id: "idle", type: "process", text: "Idle" }] } })).toThrow("invalid board")
    expect(exported({ diagram: { ...sidecar, connections: [wire("w", "idle", "gone")] } })).toThrow("invalid board")
    // An older export has no boards. Its result keeps every earlier field and value.
    const plain = scorePage(first.id, data)
    expect(plain).not.toHaveProperty("boardsHash")
    expect(scorePage(first.id, { ...data, boards: {} })).toEqual({ ...plain, boardsHash: expect.any(String) })
  })
})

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

test("reviewer verdicts belong to the selected pages and never inherit a structural pass", () => {
  const suite = "c".repeat(64)
  const page = scorePage(first.id, data)
  const other = { ...page, id: "framing-counter", boardsHash: "a".repeat(64), results: [] }
  const review = { id: page.id, documentHash: page.documentHash, response: "Private response",
    verdicts: ["correct", "missing", "incorrect"] }
  const complete = { ...review, id: other.id, boardsHash: other.boardsHash, verdicts: Array(3).fill("correct") }
  const grade = (...grades: unknown[]) => gradeReaders(suite, [page, other], { suite, grades })
  const result = grade(complete, review)
  expect(result.successful).toBe(1)
  expect(result.facts).toEqual({ correct: 4, missing: 1, incorrect: 1, total: 6 })
  expect(result.tasks.map(t => [t.id, t.complete])).toEqual([[first.id, false], ["framing-counter", true]])
  expect(JSON.stringify(result)).not.toContain(review.response)
  expect(() => grade(complete, { ...review, response: { text: review.response } })).toThrow(/^Invalid grades\./)
  expect(() => gradeReaders("d".repeat(64), [page], { suite, grades: [review] })).toThrow("suite")
  expect(() => grade(review)).toThrow("Incomplete")
  expect(() => grade(review, review)).toThrow("duplicate")
  for (const bad of [{ id: "other" }, { documentHash: suite }, { boardsHash: suite },
    { response: "  " }, { verdicts: ["correct"] }, { verdicts: ["yes", "correct", "missing"] }]) {
    expect(() => grade(review, { ...complete, ...bad })).toThrow()
  }
})

test("the CLI reports source, layout and reader outcomes separately and keeps responses private", async () => {
  const dir = await mkdtemp(join(tmpdir(), "docs-writer-"))
  try {
    const write = (id: string, data: unknown) => writeFile(join(dir, id + ".json"), JSON.stringify(data))
    const invoke = (command: string) => Bun.spawnSync([
      process.execPath, join(import.meta.dir, "run.ts"), command, dir, "--only", "rain-gauge,photo-kiosk",
    ])
    await write("run", run)
    for (const id of ["rain-gauge", "photo-kiosk"]) {
      const { title, source } = sources.find(s => s.id === id)!
      const { sourceHash } = packets.find(p => p.id === id)!
      const item = id === "rain-gauge" ? block("receipt", "code", source.split("\n\n")[1], { language: "text" })
        : block("intro", "paragraph", source)
      await write(id, { sourceHash, doc: page([item], title) })
    }
    const score = invoke("score")
    expect(score.exitCode).toBe(0)
    const report = JSON.parse(score.stdout.toString())
    expect(report).toMatchObject({
      sourceMatches: { passed: 1, total: 1 }, layoutMatches: { passed: 0, total: 1 }, readerOnly: ["photo-kiosk"],
    })
    const response = "Private text from a synthetic reader"
    const grades = report.pages.map(({ id, documentHash }: { id: string; documentHash: string }) => ({
      id, documentHash, response, verdicts: ["correct", "correct", id === "rain-gauge" ? "incorrect" : "correct"],
    }))
    await write("grades", { suite: report.suite, grades })
    const result = invoke("grade")
    expect(result.exitCode).toBe(0)
    expect(JSON.parse(result.stdout.toString()).readers).toMatchObject({ successful: 1, total: 2 })
    expect(result.stdout.toString()).not.toContain(response)
    await writeFile(join(dir, "grades.json"), response)
    const malformed = invoke("grade")
    expect(malformed.exitCode).toBe(1)
    expect(malformed.stderr.toString()).toContain("grades.json")
    expect(malformed.stderr.toString()).not.toContain(response)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

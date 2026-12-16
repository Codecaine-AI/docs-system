import {
  readChartSpec, readFileTreeEntries, readTableColumns, readTableRows, tableCellToPlainText, type DocBlock, type DocDocument,
} from "@codecaine-ai/docs-model"
import type { CanvasCardinality, InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { annotationLineRuns, expandLineRange, parseCodeAnnotations } from "../../../packages/docs-viewer/src/components/code/annotations"
import { matchesPath, pathChecks, type PathRule } from "./paths"
import { matchesBoard, type BoardRule } from "./boards"
import transfer from "./reader-sources.json"

// Exact values below are literals supplied by the fictional source. Never match
// prose, writer-chosen block IDs or the order of keys in the block dictionary.
type Rule =
  | { kind: "command"; code: string }
  | { kind: "expression"; code: string; button?: string }
  | { kind: "recovery" | "fields" | "actions"; labels: string[] }
  | { kind: "field-label"; label: string }
  | { kind: "nested-details" | "callout-bullets" | "single-rule" }
  | { kind: "output"; code: string }
  | { kind: "annotated-output"; code: string; start: number; length: number }
  | { kind: "ini-diff"; section: string; before: string; after: string }
  | { kind: "commented-program"; code: string; steps: number[] }
  | { kind: "exchanges"; pairs: Exchange[] }
  | { kind: "ordered-steps"; count: number }
  | { kind: "file-tree"; paths: string[] }
  | { kind: "quantity"; value: number; unit: string }
  | { kind: "matrix"; columns: string[]; rows: Record<string, string[]>; allowTranspose: boolean }
  | { kind: "scatter"; points: Record<string, [number, number]>; target: string }
  | { kind: "counts"; values: Record<string, number> }
  | BoardRule
  | PathRule

const rain = "station=R07\nrain_mm=--\ntime=06:30"
const receipt = "shipment=38\nbin=1 ok\nbin=2 seal-open\nbin=3 seal-open\nbin=4 seal-open\nbin=5 ok\nrelease=partial"

const row = (record: string, field: string, count: CanvasCardinality) => ({ record, field, count })
// Every state rule of the lighting panel carries the five states of the source.
const cue = { kind: "board", family: "state-machine", machine: ["Idle", "Ready", "Countdown", "Hold", "Shown"] } as const

export const checks: Record<string, Record<string, Rule>> = {
  ...Object.fromEntries(transfer.map(({ id }) => [id, {}])),
  "print-desk": {
    "inbox-first": { kind: "command", code: "desk inbox" },
    "supply-first": { kind: "command", code: "desk supply" },
  },
  "seed-library-reservations": {
    release: { kind: "expression", code: "choice == 'release'", button: "Release" },
    take: { kind: "expression", code: "choice == 'take'" },
    postpone: { kind: "expression", code: "choice == 'later'" },
  },
  // The digit meanings require a reader. An unrelated pair of bullets proves nothing.
  "reading-a-quilt-label": {},
  "theater-ticket-desk": {
    print: { kind: "expression", code: "method == 'paper'", button: "Print" },
    hold: { kind: "expression", code: "method == 'later'", button: "Hold" },
    recovery: { kind: "recovery", labels: ["Reserved", "Issued"] },
  },
  "repair-shop-pickup": {
    send: { kind: "expression", code: "pickup == 'ship'", button: "Send" },
    visit: { kind: "expression", code: "pickup == 'desk'", button: "Visit" },
    batch: { kind: "expression", code: "event == 'manifest_first_scan'" },
    recovery: { kind: "recovery", labels: ["Waiting", "Recorded", "Collected"] },
  },
  "garden-center-orders": {
    call: { kind: "expression", code: "contact == 'phone'", button: "Call me" },
    text: { kind: "expression", code: "contact == 'sms'", button: "Text me" },
    archive: { kind: "expression", code: "event == 'day_close'" },
    recovery: { kind: "recovery", labels: ["Ready", "Picked up"] },
  },
  "community-radio-announcements": {
    recovery: { kind: "recovery", labels: ["Draft", "Scheduled"] },
  },
  "ceramics-studio-bookings": { "active-field": { kind: "field-label", label: "Current limit" } },
  "tool-library-loans": {
    "active-field": { kind: "field-label", label: "In use" },
    fields: { kind: "fields", labels: ["In use", "Saved"] },
  },
  "packing-bakery-orders": {
    "active-field": { kind: "field-label", label: "Active size" },
    actions: { kind: "actions", labels: ["Boxes ordered", "Boxes packed"] },
  },
  "timing-a-relay": {
    actions: { kind: "actions", labels: ["Touches expected", "Touches recorded"] },
  },
  "book-returns": {
    counts: { kind: "counts", values: { Central: 152, East: 80, North: 37, West: 0 } },
  },
  "trail-survey": { outcomes: { kind: "nested-details" } },
  "resetting-a-field-recorder": { warning: { kind: "callout-bullets" } },
  // Readers check both paths and where they meet.
  "framing-counter": {},
  "rink-controls": {
    permissions: {
      kind: "matrix", allowTranspose: true, columns: ["Lights", "Clock", "Buzzer"],
      rows: { Coach: ["Yes", "Yes", "No"], Referee: ["No", "Yes", "Yes"], Steward: ["Yes", "No", "No"] },
    },
  },
  "loom-spools": {
    measurements: {
      kind: "matrix", allowTranspose: false, columns: ["Width (mm)", "Mass (g)"],
      rows: { S4: ["80", "255"], K2: ["85", "230"], M7: ["90", "215"] },
    },
  },
  "glider-trials": {
    outlier: {
      kind: "scatter", target: "A5",
      points: { A1: [50, 140], A2: [60, 165], A3: [70, 190], A4: [80, 215], A5: [90, 95], A6: [100, 265] },
    },
  },
  // Readers locate the task, definition and rule in the rendered page.
  "honey-counter": {},
  "butterfly-house": { alert: { kind: "single-rule" } },
  "rain-gauge": {
    reading: { kind: "annotated-output", code: rain, start: 2, length: 1 },
    output: { kind: "output", code: rain },
  },
  "archive-intake": {
    inspection: { kind: "annotated-output", code: receipt, start: 3, length: 3 },
    output: { kind: "output", code: receipt },
  },
  "photo-kiosk": {},
  "gallery-slides": {
    timing: { kind: "ini-diff", section: "[lobby]", before: "seconds=8", after: "seconds=12" },
  },
  "shuttle-count": {
    program: {
      kind: "commented-program", steps: [2, 3],
      code: "const scans = [21, 34, 21, 56, 72, 85];\nconst riders = new Set(scans).size;\nconst vans = Math.ceil(riders / 4);\nconsole.log(vans);",
    },
  },
  "aquarium-readings": {
    examples: {
      kind: "exchanges",
      pairs: [
        { request: "GET /tanks/kelp", response: '{"celsius":16}' },
        { request: "GET /tanks/reef", response: '{"celsius":26}' },
        { request: "GET /tanks/brook", response: '{"celsius":12}' },
      ],
    },
  },
  "bridge-lifts": {
    log: {
      kind: "exchanges",
      pairs: [
        { request: "POST /bridges/curlew/lifts", response: "201 Created\nlift C-31 opens 09:10" },
        { request: "POST /bridges/plover/lifts", response: '409 Conflict\n{\n  "error": "span_closing",\n  "retry_after_s": 40\n}' },
        { request: "POST /bridges/plover/lifts", response: "201 Created\nlift P-12 opens 09:14" },
      ],
    },
  },
  "lemonade-dispenser": { limit: { kind: "quantity", value: 24, unit: "L" } },
  "instrument-loans": {},
  "press-startup": { steps: { kind: "ordered-steps", count: 3 } },
  "route-files": { files: { kind: "file-tree", paths: ["day/turns.csv", "night/turns.csv", "night/lamps.csv"] } },
  ...pathChecks,
  // Canvas cases read the board sidecar. Each count belongs to the end it is listed with.
  "lighthouse-logbooks": {
    "keeper-logbooks": { kind: "board", family: "data-model", expect: "relation",
      ends: [row("Logbook", "keeper_id", "0..*"), row("Keeper", "id", "1")] },
    "logbook-entries": { kind: "board", family: "data-model", expect: "relation",
      ends: [row("Entry", "logbook_id", "1..*"), row("Logbook", "id", "1")] },
    trainer: { kind: "board", family: "data-model", expect: "relation",
      ends: [row("Keeper", "trainer_id", "0..*"), row("Keeper", "id", "0..1")] },
  },
  "bird-count-sightings": {
    "observer-link": { kind: "board", family: "data-model", expect: "relation",
      ends: [row("Sighting", "observer_id", "1..*"), row("Observer", "id", "1")] },
    "species-link": { kind: "board", family: "data-model", expect: "relation",
      ends: [row("Sighting", "species_id", "0..*"), row("Species", "id", "1")] },
    "join-record": { kind: "board", family: "data-model", expect: "join", via: "Sighting", outer: ["Observer", "Species"] },
  },
  // One check per fact in the source, so a failed run names the drawing error.
  // Each fact can be drawn on a direct wire or through a decision. Only
  // guard-notation records which one the writer drew. It is a layout match.
  "stage-light-cue": {
    guard: { ...cue, expect: "guard", from: "Ready", to: "Countdown", guard: "stage clear" },
    // The three button names are exact literals. The source describes the other three causes in a phrase.
    triggers: { ...cue, expect: "triggers", transitions: [
      { from: "Ready", to: "Countdown", trigger: "Start" },
      { from: "Countdown", to: "Hold", trigger: "Abort" },
      { from: "Hold", to: "Ready", trigger: "Reset" },
    ] },
    recovery: { ...cue, expect: "route", states: ["Countdown", "Hold", "Ready"] },
    // The source says that Reset is the only way out of Hold. It lists every move from the other states.
    "hold-exits": { ...cue, expect: "exits", exits: [{ from: "Hold", to: ["Ready"] }] },
    exits: { ...cue, expect: "exits", exits: [
      { from: "Idle", to: ["Ready"] },
      { from: "Ready", to: ["Idle", "Countdown"] },
      { from: "Countdown", to: ["Hold", "Shown"] },
    ] },
    terminal: { ...cue, expect: "terminal", state: "Shown", from: "Countdown" },
    "no-shortcut": { ...cue, expect: "forbidden-path", from: "Hold", to: "Countdown", via: "Ready" },
    "guard-notation": { ...cue, expect: "direct-guard", from: "Ready", to: "Countdown", guard: "stage clear" },
  },
}

const text = (block: DocBlock) => block.text?.map(span => span.insert).join("") ?? ""
const heading = (block?: DocBlock) => block?.type === "heading" && text(block).trim() !== ""

function labeledRows(table: DocBlock, labels: string[]) {
  if (table.type !== "structured-table") return false
  const width = readTableColumns(table).length
  if (width < 2) return false
  const rows = readTableRows(table).map(row => row.map(tableCellToPlainText))
  return labels.every(label => {
    const matches = rows.filter(row => row[0] === label)
    return matches.length === 1 && matches[0].length === width && matches[0].every(cell => cell.trim() !== "")
  })
}

function matchesMatrix(table: DocBlock, rule: Extract<Rule, { kind: "matrix" }>) {
  const headers = readTableColumns(table).map(tableCellToPlainText)
  const rows = readTableRows(table).map(row => row.map(tableCellToPlainText))
  function cell(label: string, column: string) {
    const index = headers.indexOf(column)
    const matches = rows.filter(row => row[0] === label)
    if (index < 1 || headers.lastIndexOf(column) !== index || matches.length !== 1) return
    return matches[0][index]
  }
  const matches = (transpose: boolean) => Object.entries(rule.rows).every(([label, values]) =>
    rule.columns.every((column, i) => (transpose ? cell(column, label) : cell(label, column)) === values[i]))
  return matches(false) || (rule.allowTranspose && matches(true))
}

function bullet(block: DocBlock) {
  return block.type === "list-item" && !block.props.ordered && block.props.checked === undefined && text(block).trim() !== ""
}

// Only visible text and table cells are evidence. Ignore hidden descriptions
// and metadata. Join formatting spans, but do not join two different cells.
function visibleText(block: DocBlock): string[] {
  if (block.type === "structured-table") {
    return [...readTableColumns(block), ...readTableRows(block).flat()].map(tableCellToPlainText)
  }
  if (block.type === "callout" && typeof block.props.title === "string") return [block.props.title, text(block)]
  return ["list-item", "paragraph", "heading", "callout"].includes(block.type) ? [text(block)] : []
}

function hasLabel(block: DocBlock, label: string) {
  return visibleText(block).some(value => {
    for (let i = value.indexOf(label); i >= 0; i = value.indexOf(label, i + 1)) {
      if (!/[\p{L}\p{N}_]$/u.test(value.slice(0, i)) && !/^[\p{L}\p{N}_]/u.test(value.slice(i + label.length))) return true
    }
    return false
  })
}

function bulletPair(parent: DocBlock, doc: DocDocument, stopAtHeading = false) {
  let previous: DocBlock | undefined
  for (const id of parent.children) {
    const child = doc.blocks[id]
    if (stopAtHeading && child.type === "heading") break
    if (previous && bullet(previous) && bullet(child)) return [previous, child]
    previous = child
  }
}

function focusedEdit(value: string, rule: Extract<Rule, { kind: "ini-diff" }>) {
  const lines = value.trim().split(/\r?\n/)
  if (lines[0].startsWith("--- ") && lines[1]?.startsWith("+++ ")) lines.splice(0, 2)
  if (/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(lines[0])) lines.shift()
  return lines.length === 3 && lines[0].trim() === rule.section
    && lines[1].trimEnd() === "-" + rule.before && lines[2].trimEnd() === "+" + rule.after
}

// Match the known statements before looking for a trailing comment. Never run the program.
function commentedProgram(value: string, rule: Extract<Rule, { kind: "commented-program" }>) {
  const statements = rule.code.split("\n")
  let next = 0
  let preceding = false
  let attached = false
  for (const raw of value.split("\n")) {
    const line = raw.trim()
    if (!line) {
      preceding = false
      continue
    }
    const statement = statements[next]
    const code = statement !== undefined && line.startsWith(statement)
    const suffix = code ? line.slice(statement.length).trim() : line
    let comment = ""
    if (suffix.startsWith("//")) comment = suffix.slice(2)
    else if (suffix.startsWith("/*") && suffix.indexOf("*/", 2) === suffix.length - 2) comment = suffix.slice(2, -2)
    else if (suffix) return false
    const nonempty = comment.trim() !== ""
    if (!code) {
      preceding ||= nonempty
      continue
    }
    next++
    if (rule.steps.includes(next) && (preceding || nonempty)) attached = true
    preceding = false
  }
  return next === statements.length && attached
}

// One request and the exact reply to it, in the order of the source log. Either
// literal can span lines. A retry repeats the request literal in a later entry.
export type Exchange = { request: string; response: string }
type Literal = { request: boolean; value: string; lines: string[] }
type Payload = { request: boolean; value: string; block: DocBlock }

const splitLines = (value: string) => value.split(/\r?\n/)

// Read the request and reply literals of one code block in order. Each line of a
// literal must match exactly. Blank lines separate literals and never change one.
// A block with no literal is another example and yields nothing. A block that adds
// other text to a literal no longer shows the exact content, so it yields undefined.
function payloads(block: DocBlock, literals: Literal[]) {
  const lines = splitLines(text(block))
  const found: Payload[] = []
  let other = false
  for (let i = 0; i < lines.length;) {
    const literal = literals.find(({ lines: own }) => own.every((line, j) => lines[i + j] === line))
    if (literal) found.push({ request: literal.request, value: literal.value, block })
    else if (lines[i].trim()) other = true
    i += literal?.lines.length ?? 1
  }
  return found.length && other ? undefined : found
}

// Pair each reply with a request by position alone. A run of k requests takes the
// next k replies in order, so a request beside its reply is the run k = 1. One
// request also takes several replies in a row, as when a page shows a retried
// request once. A section that shows both directions must pair by itself.
function pairUp(sections: Payload[][], requestOf: Map<Payload, Payload>) {
  let open: Payload[] = []
  let answered = 0
  // End the run. The result is false when a request still waits for its reply.
  const close = () => {
    const complete = answered >= open.length
    open = []
    answered = 0
    return complete
  }
  for (const section of sections) {
    const both = section.some(payload => payload.request) && section.some(payload => !payload.request)
    if (both && !close()) return false
    for (const payload of section) {
      if (payload.request) {
        if (answered && !close()) return false
        open.push(payload)
        continue
      }
      const request = answered < open.length ? open[answered] : open.length === 1 ? open[0] : undefined
      if (!request) return false
      requestOf.set(payload, request)
      answered++
    }
    if (both && !close()) return false
  }
  return close()
}

// Grade the facts and never the layout. For each request, the replies that the page
// pairs with it must equal its source replies, in order. So a missing, repeated,
// altered or exchanged reply fails, and a retry keeps its place after the first try.
// Only code blocks count. Requests and replies pair only under one parent, where a
// heading starts a section. Heading text and prose never count.
export function exchanges(doc: DocDocument, pairs: Exchange[]) {
  // Try the longest literal first, so a short literal never claims the first lines of a longer one.
  const literals = pairs.flatMap(({ request, response }) => [{ request: true, value: request }, { request: false, value: response }])
    .map(literal => ({ ...literal, lines: splitLines(literal.value) }))
    .sort((a, b) => b.lines.length - a.lines.length)
  // Every payload on the page, in reading order.
  const shown: Payload[] = []
  const requestOf = new Map<Payload, Payload>()
  function read(parent: DocBlock): boolean {
    let section: Payload[] = []
    const sections = [section]
    for (const id of parent.children) {
      const block = doc.blocks[id]
      if (block.type === "heading") sections.push(section = [])
      if (block.type === "code") {
        const own = payloads(block, literals)
        if (!own) return false
        section.push(...own)
        shown.push(...own)
      }
      if (!read(block)) return false
    }
    return pairUp(sections, requestOf)
  }
  if (!read(doc.blocks[doc.root])) return
  const page = shown.flatMap(reply => {
    const request = requestOf.get(reply)
    return request ? [{ request: request.value, response: reply.value }] : []
  })
  const replies = (log: Exchange[], request: string) => JSON.stringify(log.filter(entry => entry.request === request).map(entry => entry.response))
  if (pairs.every(({ request }) => replies(page, request) === replies(pairs, request))) return [...new Set(shown.map(payload => payload.block))]
}

// A witness records adjacent siblings and any required direct children. Readers
// verify that their meanings correspond and that the instructions are correct.
function witness(rule: Rule, blocks: DocBlock[], doc: DocDocument): DocBlock[] | undefined {
  for (const [i, block] of blocks.entries()) {
    const previous = blocks[i - 1]
    switch (rule.kind) {
      case "ordered-steps": {
        const steps = blocks.slice(i, i + rule.count)
        if (steps.length === rule.count && steps.every(step => step.type === "list-item"
          && step.props.ordered === true && step.props.checked === undefined && text(step).trim())) return steps
        break
      }
      case "file-tree": {
        if (block.type !== "file-tree") break
        const paths = new Set(readFileTreeEntries(block).map(entry => entry.path))
        if (rule.paths.every(path => paths.has(path))) return [block]
        break
      }
      case "quantity": {
        // Match a whole amount and its unit. A larger number, a fraction or a rate changes the fact.
        const amounts = /(?<![\p{L}\p{N}\p{Pd}_.,+−/])(\d+)\s*([\p{L}]+)(?![\p{L}\p{N}_/])/gu
        if (visibleText(block).some(value => Array.from(value.matchAll(amounts))
          .some(([, amount, unit]) => amount === String(rule.value) && unit === rule.unit))) return [block]
        break
      }
      case "nested-details": {
        if (!previous || !bullet(previous) || !bullet(block)) break
        const left = bulletPair(previous, doc)
        const right = bulletPair(block, doc)
        if (left && right) return [previous, ...left, block, ...right]
        break
      }
      case "callout-bullets": {
        if (block.type !== "callout") break
        const facts = bulletPair(block, doc, true)
        if (facts) return [block, ...facts]
        const next = blocks.slice(i + 1, i + 3)
        if (next.length === 2 && next.every(bullet)) return [block, ...next]
        break
      }
      case "single-rule": {
        if (block.type !== "callout" || typeof block.props.title !== "string" || !block.props.title.trim()) break
        if (!block.children.length && text(block).trim()) return [block]
        if (text(block).trim() || block.children.length !== 1) break
        const detail = doc.blocks[block.children[0]]
        if ((bullet(detail) || (detail.type === "paragraph" && text(detail).trim())) && !detail.children.length) return [block, detail]
        break
      }
      case "output":
        if (block.type === "code" && text(block) === rule.code) return [block]
        break
      case "annotated-output": {
        if (block.type !== "code" || text(block) !== rule.code) break
        const notes = parseCodeAnnotations(block.props.annotations)
        if (!notes) break
        // Match one intact run in the reader. An earlier note can own a line in the middle.
        const count = rule.code.split("\n").length
        if (annotationLineRuns(count, notes).some(run => {
          const { lines } = notes[run.annotationIndex]
          return run.start === rule.start && run.length === rule.length
            && expandLineRange(lines, count).size === rule.length
        })) return [block]
        break
      }
      case "ini-diff":
        if (block.type === "code" && focusedEdit(text(block), rule)) return [block]
        break
      case "commented-program":
        if (block.type === "code" && commentedProgram(text(block), rule)) return [block]
        break
      case "matrix":
        if (block.type === "structured-table" && matchesMatrix(block, rule)) return [block]
        break
      case "scatter": {
        if (block.type !== "chart") break
        const chart = readChartSpec(block.props)
        if (!chart.ok || chart.spec.chartType !== "scatter") break
        const { focal, data: { points } } = chart.spec
        const expected = Object.values(rule.points)
        if (points.length !== expected.length || !expected.every(([x, y]) =>
          points.some(point => point.x === x && point.y === y))) break
        const [x, y] = rule.points[rule.target]
        const selected = points.filter(point => point.id === focal)
        if (selected.length !== 1 || selected[0].x !== x || selected[0].y !== y) break
        // Flight codes can appear in the summary. Both measurements must be on the point.
        const codes = (s = ""): string[] => s.match(/\bA\d+\b/g) ?? []
        const label = selected[0].label ?? ""
        const names = codes(label)
        if (names.length > 1 || (names.length === 1 && names[0] !== rule.target)) break
        if (!names.length && !codes(chart.spec.summary).includes(rule.target)) break
        if (points.some(point => point.id !== focal && codes(point.label).includes(rule.target))) break
        const values = Array.from(label.matchAll(/(?<![\w.+-])(\d+(?:\.\d+)?)\s*cm\b/g), match => Number(match[1]))
        if (values.length === 2 && values[0] === x && values[1] === y) return [block]
        break
      }
      case "counts": {
        // A lookup can give each label and count in its own row.
        if (block.type === "structured-table" && readTableColumns(block).length === 2) {
          const rows = readTableRows(block).map(row => row.map(tableCellToPlainText))
          const expected = Object.entries(rule.values)
          if (rows.length === expected.length && [0, 1].some(column =>
            expected.every(([label, count]) => rows.some(row =>
              row[column] === label && row[1 - column] === String(count))))) return [block]
        }
        if (block.type !== "chart") break
        const chart = readChartSpec(block.props)
        if (!chart.ok || chart.spec.chartType !== "bar") break
        // The data holds the counts. Bar direction and category order change only the drawing.
        // A second series gives each category two numbers, so it never counts.
        const { categories, series } = chart.spec.data
        if (series.length !== 1) break
        const expected = Object.entries(rule.values)
        if (categories.length === expected.length && expected.every(([label, count]) =>
          series[0].values[categories.indexOf(label)] === count)) return [block]
        break
      }
      case "command": {
        // An inline command can be the first command under a symptom too.
        const firstCommand = block.type === "code" ? text(block)
          : block.type === "paragraph" ? block.text?.find(span => span.attributes?.code)?.insert : undefined
        if (firstCommand === rule.code && heading(previous)) return [previous, block]
        break
      }
      case "expression": {
        if (block.type !== "code" || text(block) !== rule.code) break
        if (!rule.button) return [block]
        if (previous && previous.type !== "structured-table" && hasLabel(previous, rule.button)) return [previous, block]
        const title = blocks[i - 2]
        if (heading(title) && text(title) === rule.button && previous.type === "paragraph" && text(previous).trim()) {
          return [title, previous, block]
        }
        break
      }
      case "field-label":
        if (hasLabel(block, rule.label)) return [block]
        break
      case "fields":
      case "recovery":
      case "actions": {
        if (!labeledRows(block, rule.labels)) break
        if (rule.kind !== "actions") return [block]
        // Both sources compare two counts. The three outcomes are <, = and >.
        const first = i + (blocks[i + 1]?.type === "paragraph" ? 2 : 1)
        const actions = blocks.slice(first, first + 3)
        if (actions.length === 3 && actions.every(bullet)) return [block, ...actions]
        break
      }
    }
  }
}

// Source matches compare literal data or relationships in the supported block.
// A placement convention, even one that also checks a literal, is a layout observation.
function measure(rule: Rule): "source" | "layout" {
  switch (rule.kind) {
    case "board":
      return rule.expect === "direct-guard" ? "layout" : "source"
    case "path":
    case "exchanges":
    case "matrix":
    case "counts":
    case "output":
    case "file-tree":
    case "field-label":
    case "quantity":
      return "source"
    case "expression":
      return rule.button ? "layout" : "source"
    case "command":
    case "recovery":
    case "fields":
    case "actions":
    case "nested-details":
    case "callout-bullets":
    case "single-rule":
    case "annotated-output":
    case "ini-diff":
    case "commented-program":
    case "ordered-steps":
    case "scatter":
      return "layout"
    default:
      return rule satisfies never
  }
}

// `boards` maps a canvas block ID to its sidecar. A canvas block with no
// sidecar in the export proves nothing, so a board check on it fails.
export function evaluate(id: string, doc: DocDocument, boards: ReadonlyMap<string, InteractiveCanvasDocument> = new Map()) {
  // A step may own headings and copy blocks. Preserve parent boundaries so
  // the tail of one list item cannot satisfy a check for the next item.
  const groups = Object.values(doc.blocks).filter(b => b.children.length)
    .map(parent => parent.children.map(key => doc.blocks[key]))
  function findEvidence(rule: Rule) {
    if (rule.kind === "exchanges") return exchanges(doc, rule.pairs)
    if (rule.kind === "board" || rule.kind === "path") {
      for (const block of groups.flat()) {
        if (block.type !== "canvas") continue
        const board = boards.get(block.id)
        if (board && (rule.kind === "path" ? matchesPath(rule, board) : matchesBoard(rule, board))) return [block]
      }
      return
    }
    for (const blocks of groups) {
      const match = witness(rule, blocks, doc)
      if (match) return match
    }
  }
  return Object.entries(checks[id]).map(([name, rule]) => {
    const evidence = findEvidence(rule)
    return { id: id + "/" + name, rule, measure: measure(rule), passed: !!evidence?.length, blocks: evidence?.map(block => block.id) ?? [] }
  })
}

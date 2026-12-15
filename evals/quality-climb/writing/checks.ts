import {
  readChartSpec, readCodeAnnotations, readFileTreeEntries, readTableColumns, readTableRows, tableCellToPlainText, type DocBlock, type DocDocument,
} from "@codecaine-ai/docs-model"
import type { CanvasCardinality, InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { matchesBoard, type BoardRule } from "./boards"

// Exact values below are literals supplied by the fictional source. Never match
// prose, writer-chosen block IDs or the order of keys in the block dictionary.
type Rule =
  | { kind: "command"; code: string }
  | { kind: "expression"; code: string; button?: string }
  | { kind: "recovery" | "fields" | "actions"; labels: string[] }
  | { kind: "confirmation" | "nested-details" | "callout-bullets" | "single-rule" }
  | { kind: "annotated-output"; code: string; line: string }
  | { kind: "ini-diff"; section: string; before: string; after: string }
  | { kind: "commented-program"; code: string; steps: number[] }
  | { kind: "exchanges"; pairs: Record<string, string> }
  | { kind: "ordered-steps"; count: number }
  | { kind: "file-tree"; paths: string[] }
  | { kind: "capacity"; liters: number }
  | { kind: "matrix"; columns: string[]; rows: Record<string, string[]>; allowTranspose: boolean }
  | { kind: "scatter"; points: Record<string, [number, number]>; target: string }
  | { kind: "counts"; values: Record<string, number> }
  | BoardRule

const row = (record: string, field: string, count: CanvasCardinality) => ({ record, field, count })

export const checks: Record<string, Record<string, Rule>> = {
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
  "ceramics-studio-bookings": { confirmation: { kind: "confirmation" } },
  "tool-library-loans": {
    confirmation: { kind: "confirmation" },
    fields: { kind: "fields", labels: ["In use", "Saved"] },
  },
  "packing-bakery-orders": {
    confirmation: { kind: "confirmation" },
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
    reading: { kind: "annotated-output", code: "station=R07\nrain_mm=--\ntime=06:30", line: "2" },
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
      pairs: {
        "GET /tanks/kelp": '{"celsius":16}',
        "GET /tanks/reef": '{"celsius":26}',
        "GET /tanks/brook": '{"celsius":12}',
      },
    },
  },
  "lemonade-dispenser": { limit: { kind: "capacity", liters: 24 } },
  "instrument-loans": {},
  "press-startup": { steps: { kind: "ordered-steps", count: 3 } },
  "route-files": { files: { kind: "file-tree", paths: ["day/turns.csv", "night/turns.csv", "night/lamps.csv"] } },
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
  // Four checks, one per way the lighting panel can be drawn wrongly.
  "stage-light-cue": {
    guard: { kind: "board", family: "state-machine", expect: "guard", from: "Ready", to: "Countdown", guard: "stage clear" },
    recovery: { kind: "board", family: "state-machine", expect: "route", states: ["Countdown", "Hold", "Ready"] },
    terminal: { kind: "board", family: "state-machine", expect: "terminal", state: "Shown", from: "Countdown" },
    "no-shortcut": { kind: "board", family: "state-machine", expect: "forbidden-path", from: "Hold", to: "Countdown", via: "Ready" },
  },
}

const text = (block: DocBlock) => block.text?.map(span => span.insert).join("") ?? ""
const heading = (block?: DocBlock) => block?.type === "heading" && text(block).trim() !== ""

function labeledRows(table: DocBlock, labels: string[], recovery: boolean) {
  if (table.type !== "structured-table") return false
  const width = readTableColumns(table).length
  if (recovery ? width !== 3 : width < 2) return false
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

function startsBold(block: DocBlock) {
  if (!bullet(block)) return false
  const spans = block.text?.filter(span => span.insert.trim())
  return spans?.[0]?.attributes?.bold === true && spans.some(span => !span.attributes?.bold)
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

// Check uniqueness across the page, but never join sections from different parents.
function exchanges(groups: DocBlock[][], pairs: Record<string, string>) {
  const payloads = new Set([...Object.keys(pairs), ...Object.values(pairs)])
  const seen = new Set<string>()
  const sections: { parent: DocBlock[]; title: DocBlock; code: DocBlock[]; lines: string[] }[] = []
  for (const parent of groups) {
    let title: DocBlock | undefined
    for (const block of parent) {
      if (block.type === "heading") title = block
      if (block.type !== "code") continue
      const lines = text(block).split(/\r?\n/).filter(line => line.trim())
      if (!lines.some(line => payloads.has(line))) continue
      if (!title || !heading(title)) return
      for (const line of lines) {
        if (!payloads.has(line) || seen.has(line)) return
        seen.add(line)
      }
      if (sections.at(-1)?.title !== title) sections.push({ parent, title, code: [], lines: [] })
      const section = sections[sections.length - 1]
      section.code.push(block)
      section.lines.push(...lines)
    }
  }
  if (sections.length !== 2 || seen.size !== payloads.size) return
  const [requests, responses] = sections
  if (requests.parent !== responses.parent) return
  const size = Object.keys(pairs).length
  if (!sections.every(s => s.lines.length === size && (s.code.length === 1 || s.code.length === size))) return
  if (requests.lines.every((line, i) => pairs[line] === responses.lines[i])) {
    return sections.flatMap(s => [s.title, ...s.code])
  }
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
      case "capacity": {
        if (block.type !== "callout" || block.props.tone !== "warning" || typeof block.props.title !== "string") break
        const amounts = block.props.title.matchAll(/(?<![\p{L}\p{N}\p{Pd}_.,+−/])(\d+)\s*L(?![\p{L}\p{N}_/])/gu)
        if (Array.from(amounts).some(match => match[1] === String(rule.liters))) return [block]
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
        if (block.type !== "callout" || typeof block.props.title !== "string" || !block.props.title.trim()
          || text(block).trim() || block.children.length !== 1) break
        const detail = doc.blocks[block.children[0]]
        if (bullet(detail) && !detail.children.length) return [block, detail]
        break
      }
      case "annotated-output":
        if (block.type === "code" && text(block) === rule.code && readCodeAnnotations(block)
          .some(({ lines, note }) => lines.trim() === rule.line && note.trim())) return [block]
        break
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
        if (block.type !== "chart") break
        const chart = readChartSpec(block.props)
        if (!chart.ok || chart.spec.chartType !== "bar") break
        const { orientation, categories, series } = chart.spec.data
        if (orientation !== "horizontal" || series.length !== 1) break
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
        const title = blocks[i - 2]
        if (heading(title) && text(title) === rule.button && previous.type === "paragraph" && text(previous).trim()) {
          return [title, previous, block]
        }
        break
      }
      case "confirmation":
        if (block.type === "callout" && block.props.tone === "info" && previous?.type === "list-item"
          && previous.props.ordered === true && heading(blocks[i + 1])) return [previous, block, blocks[i + 1]]
        break
      case "fields":
      case "recovery":
      case "actions": {
        if (!labeledRows(block, rule.labels, rule.kind === "recovery")) break
        if (rule.kind !== "actions") return [block]
        // Both sources compare two counts. The three outcomes are <, = and >.
        const first = i + (blocks[i + 1]?.type === "paragraph" ? 2 : 1)
        const actions = blocks.slice(first, first + 3)
        if (actions.length === 3 && actions.every(startsBold)) return [block, ...actions]
        break
      }
    }
  }
}

// `boards` maps a canvas block ID to its sidecar. A canvas block with no
// sidecar in the export proves nothing, so a board check on it fails.
export function evaluate(id: string, doc: DocDocument, boards: ReadonlyMap<string, InteractiveCanvasDocument> = new Map()) {
  // A step may own headings and copy blocks. Preserve parent boundaries so
  // the tail of one list item cannot satisfy a check for the next item.
  const groups = Object.values(doc.blocks).filter(b => b.children.length)
    .map(parent => parent.children.map(key => doc.blocks[key]))
  return Object.entries(checks[id]).map(([name, rule]) => {
    const evidence = rule.kind === "exchanges" ? exchanges(groups, rule.pairs)
      : rule.kind === "board" ? groups.flat().filter(block => {
        const board = block.type === "canvas" ? boards.get(block.id) : undefined
        return board !== undefined && matchesBoard(rule, board)
      }).slice(0, 1)
      : groups.map(blocks => witness(rule, blocks, doc)).find(Boolean)
    return { id: id + "/" + name, rule, passed: !!evidence?.length, blocks: evidence?.map(block => block.id) ?? [] }
  })
}

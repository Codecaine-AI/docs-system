import {
  readChartSpec, readTableColumns, readTableRows, tableCellToPlainText, type DocBlock, type DocDocument,
} from "@codecaine-ai/docs-model"

// Exact values below are literals supplied by the fictional source. Never match
// prose, writer-chosen block IDs or the order of keys in the block dictionary.
type Rule =
  | { kind: "command"; code: string }
  | { kind: "expression"; code: string; button?: string }
  | { kind: "recovery" | "fields" | "actions"; labels: string[] }
  | { kind: "confirmation" | "nested-details" | "callout-bullets" }
  | { kind: "counts"; values: Record<string, number> }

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

function bullet(block: DocBlock) {
  return block.type === "list-item" && !block.props.ordered && block.props.checked === undefined && text(block).trim() !== ""
}

function startsBold(block: DocBlock) {
  if (!bullet(block)) return false
  const spans = block.text?.filter(span => span.insert.trim())
  return spans?.[0]?.attributes?.bold === true && spans.some(span => !span.attributes?.bold)
}

function bulletPair(parent: DocBlock, doc: DocDocument) {
  const children = parent.children.map(id => doc.blocks[id])
  const second = children.findIndex((child, i) => i > 0 && bullet(children[i - 1]) && bullet(child))
  return second < 0 ? undefined : children.slice(second - 1, second + 1)
}

// A witness records adjacent siblings and any required direct children. Readers
// verify that their meanings correspond and that the instructions are correct.
function witness(rule: Rule, blocks: DocBlock[], doc: DocDocument): DocBlock[] | undefined {
  for (const [i, block] of blocks.entries()) {
    const previous = blocks[i - 1]
    switch (rule.kind) {
      case "nested-details": {
        if (!previous || !bullet(previous) || !bullet(block)) break
        const left = bulletPair(previous, doc)
        const right = bulletPair(block, doc)
        if (left && right) return [previous, ...left, block, ...right]
        break
      }
      case "callout-bullets": {
        if (block.type !== "callout") break
        const facts = bulletPair(block, doc)
        if (facts) return [block, ...facts]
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

export function evaluate(id: string, doc: DocDocument) {
  // A step may own headings and copy blocks. Preserve parent boundaries so
  // the tail of one list item cannot satisfy a check for the next item.
  const groups = Object.values(doc.blocks).filter(b => b.children.length)
    .map(parent => parent.children.map(key => doc.blocks[key]))
  return Object.entries(checks[id]).map(([name, rule]) => {
    const evidence = groups.map(blocks => witness(rule, blocks, doc)).find(Boolean)
    return { id: id + "/" + name, rule, passed: !!evidence, blocks: evidence?.map(block => block.id) ?? [] }
  })
}

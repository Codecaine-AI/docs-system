import { createHash } from "node:crypto"
import { validateInteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { validateSequenceDocument } from "@codecaine-ai/sequence/schema"
import { checkStateProps, validateDocDocument, type DocBlock } from "@codecaine-ai/docs-model"
import type { Comparison, Fragment } from "./case"
import { systems } from "./cases/systems"
import { reference } from "./cases/reference"
import { processes } from "./cases/processes"
import { charts } from "./cases/charts"
import { media } from "./cases/media"
import { handoff, writing } from "./cases/writing"
import { support } from "./cases/support"
import { details } from "./cases/details"
import { branches } from "./cases/branches"
import { reading } from "./cases/reading"
import { notes } from "./cases/notes"
import { navigation } from "./cases/navigation"
import { examples } from "./cases/examples"
import { titles } from "./cases/titles"
import { voice } from "./cases/voice"
import { annotations } from "./cases/annotations"
import { tones } from "./cases/tones"
import { lookups } from "./cases/lookups"
import { exchanges } from "./cases/exchanges"
import { lists } from "./cases/lists"
import { files } from "./cases/files"
import { phrasing } from "./cases/phrasing"

type CalloutHeading = "title"
const groups: [string, string, Comparison[], CalloutHeading?][] = [
  ["systems", "Workflows and system structure", systems],
  ["reference", "Files, data and interfaces", reference],
  ["processes", "Steps and handoffs", processes],
  ["charts", "Charts and schedules", charts],
  ["writing", "Wording and page structure", writing],
  ["media", "Screenshots and captions", media],
  ["support", "Setup and troubleshooting", support],
  ["handoff", "Editing and publishing", handoff],
  ["details", "Warnings, results and examples", details],
  ["branches", "Decisions and optional steps", branches],
  ["reading", "Reading charts, roles and measurements", reading],
  ["notes", "Warnings and notes", notes],
  ["navigation", "Finding a section", navigation],
  ["examples", "Code and expected results", examples],
  ["titles", "Warning titles", titles, "title"],
  ["voice", "Writing instructions", voice],
  ["annotations", "Code notes and edits", annotations],
  ["tones", "Callout titles", tones, "title"],
  ["lookups", "Finding values in tables", lookups],
  ["exchanges", "Requests and responses", exchanges],
  ["lists", "Steps and checklists", lists],
  ["files", "Finding files and settings", files],
  ["phrasing", "Explaining a task", phrasing],
]

function page(id: string, parts: Fragment[], calloutHeading?: CalloutHeading) {
  const root: DocBlock = { id: "root", type: "paragraph", children: [], props: {} }
  const blocks: Record<string, DocBlock> = { root }
  const assets: Record<string, unknown> = Object.create(null)
  if (!parts.length) throw Error("Empty option " + id)
  function add(parent: DocBlock, key: string, { type, props, text, asset, children }: Fragment) {
    const problems = checkStateProps(type, props)
    if (problems.length) throw Error(key + ": " + JSON.stringify(problems))
    if (type === "html" || type === "app-embed" || type === "video") throw Error("Unsupported embed " + key)
    if (type === "canvas" && !validateInteractiveCanvasDocument(asset).ok) throw Error("Invalid canvas " + key)
    if (type === "sequence" && !validateSequenceDocument(asset).ok) throw Error("Invalid sequence " + key)
    if (type === "image-grid") Object.assign(assets, asset)
    else if (asset !== undefined) assets[String(props.src)] = asset
    blocks[key] = { id: key, type, props, children: [], ...(text === undefined ? {} : { text: [{ insert: text }] }) }
    parent.children.push(key)
    children?.forEach((child, index) => add(blocks[key], key + "-" + index, child))
  }
  parts.forEach((part, index) => add(root, id + "-" + index, part))
  const checked = validateDocDocument({ schemaVersion: 1, id, title: id, root: "root", blocks })
  if (!checked.ok) throw Error(JSON.stringify(checked.issues))
  // Include presentation in the revision without changing earlier pages.
  return { doc: checked.document, assets, ...(calloutHeading ? { calloutHeading } : {}) }
}

export function catalog(input = groups) {
  const seen = new Set<string>()
  function claim(id: string) {
    if (!/^[a-z0-9-]+$/.test(id) || seen.has(id)) throw Error("Invalid or repeated ID " + id)
    seen.add(id)
  }
  return input.map(([id, title, comparisons, calloutHeading]) => {
    claim(id)
    if (comparisons.length !== 5) throw Error("Expected five comparisons in " + id)
    const pairs = comparisons.map(({ id, title, question, A, B }) => {
      claim(id)
      if (!title.trim() || !question.trim() || JSON.stringify(A) === JSON.stringify(B)) throw Error("Invalid pair " + id)
      return { id, title, question, A: page(id + "-a", A, calloutHeading), B: page(id + "-b", B, calloutHeading) }
    })
    // Adding a batch does not change the identity of any existing ballot.
    const revision = createHash("sha256").update(JSON.stringify(pairs)).digest("hex")
    return { id, title, revision, pairs }
  })
}

export type Batch = ReturnType<typeof catalog>[number]

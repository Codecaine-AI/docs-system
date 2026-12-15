import { createHash } from "node:crypto"
import { validateInteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { validateSequenceDocument } from "@codecaine-ai/sequence/schema"
import { checkStateProps, validateDocDocument, type DocBlock } from "@codecaine-ai/docs-model"
import type { Comparison, Fragment } from "./case"
import { isReviewEmbed, liveMedia } from "./cases/live-media"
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

import { plan } from "./audit"
import { instructionContext } from "./cases/instruction-context"
import { guideRoutes } from "./cases/guide-routes"
import { recoveryPaths } from "./cases/recovery-paths"
import { referenceDensity } from "./cases/reference-density"
import { exampleContext } from "./cases/example-context"
import { technicalViews } from "./cases/technical-views"
import { diagramReading } from "./cases/diagram-reading"
import { chartReading } from "./cases/chart-reading"
import { embeddedMedia } from "./cases/embedded-media"
import { modelMarks } from "./cases/model-marks"
import { modelJoins } from "./cases/model-joins"
import { stateChanges } from "./cases/state-changes"
import { ownershipMaps } from "./cases/ownership-maps"
import { routeTracing } from "./cases/route-tracing"
import { processDetail } from "./cases/process-detail"
import { recordActions } from "./cases/record-actions"
import { codeTraces } from "./cases/code-traces"
import { changeExamples } from "./cases/change-examples"
import { linkedGuides } from "./cases/linked-guides"
import { longTasks } from "./cases/long-tasks"
import { chartValues } from "./cases/chart-values"
import { tableActions } from "./cases/table-actions"
import { calloutContext } from "./cases/callout-context"
import { sourceWriting } from "./cases/source-writing"
import { imageAccess } from "./cases/image-access"

type CalloutHeading = "title"
type Group = [string, string, Comparison[], CalloutHeading?]
const released: Record<string, Comparison[]> = {
  "instruction-context": instructionContext,
  "guide-routes": guideRoutes,
  "recovery-paths": recoveryPaths,
  "reference-density": referenceDensity,
  "example-context": exampleContext,
  "technical-views": technicalViews,
  "diagram-reading": diagramReading,
  "chart-reading": chartReading,
  "embedded-media": embeddedMedia,
  "model-marks": modelMarks,
  "model-joins": modelJoins,
  "state-changes": stateChanges,
  "ownership-maps": ownershipMaps,
  "route-tracing": routeTracing,
  "process-detail": processDetail,
  "record-actions": recordActions,
  "code-traces": codeTraces,
  "change-examples": changeExamples,
  "linked-guides": linkedGuides,
  "long-tasks": longTasks,
  "chart-values": chartValues,
  "table-actions": tableActions,
  "callout-context": calloutContext,
  "source-writing": sourceWriting,
  "image-access": imageAccess,
  "live-media": liveMedia,
}

const groups: Group[] = [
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
  ...plan.map(({ id, title }): Group => [id, title, released[id]]),
]

function documentPart(id: string, parts: Fragment[], paths: Map<string, string>) {
  const root: DocBlock = { id: "root", type: "paragraph", children: [], props: {} }
  const blocks: Record<string, DocBlock> = { root }
  const assets: Record<string, unknown> = Object.create(null)
  if (!parts.length) throw Error("Empty option " + id)
  function add(parent: DocBlock, key: string, { type, props, text, spans, asset, children, to, pageRef, anchor }: Fragment) {
    if (anchor) {
      if (!/^[a-z0-9-]+$/.test(anchor)) throw Error("Invalid review anchor " + anchor)
      key = id + "-at-" + anchor
    }
    if (blocks[key]) throw Error("Repeated block " + key)
    const problems = checkStateProps(type, props)
    if (problems.length) throw Error(key + ": " + JSON.stringify(problems))
    if (type === "html" || type === "app-embed" || type === "video") {
      if (!isReviewEmbed(type, props, asset)) throw Error("Unsupported embed " + key)
    }
    if (type === "canvas" && !validateInteractiveCanvasDocument(asset).ok) throw Error("Invalid canvas " + key)
    if (type === "sequence" && !validateSequenceDocument(asset).ok) throw Error("Invalid sequence " + key)
    if (type === "image-grid") Object.assign(assets, asset)
    else if (asset !== undefined) assets[String(type === "app-embed" ? props.app : props.src)] = asset
    const path = pageRef && paths.get(pageRef)
    if (pageRef && (!path || path === id || !text?.trim() || to || spans)) throw Error("Invalid guide reference " + pageRef)
    if (spans && (text || to || spans.some(s => s.attributes?.link || s.attributes?.reference))) throw Error("Use a local guide link " + key)
    const content: DocBlock["text"] = spans ?? (text === undefined ? undefined
      : path ? [{ insert: text, attributes: { reference: { kind: "doc", path, label: text } } }]
      : [{ insert: text, ...(to ? { attributes: { link: "#review-" + to } } : {}) }])
    blocks[key] = { id: key, type, props, children: [], ...(content ? { text: content } : {}) }
    parent.children.push(key)
    children?.forEach((child, index) => add(blocks[key], key + "-" + index, child))
  }
  parts.forEach((part, index) => add(root, id + "-" + index, part))
  const checked = validateDocDocument({ schemaVersion: 1, id, title: id, root: "root", blocks })
  if (!checked.ok) throw Error(JSON.stringify(checked.issues))
  return { doc: checked.document, assets }
}

function page(id: string, parts: Fragment[], calloutHeading?: CalloutHeading) {
  const chapters: Fragment[][] = [[]]
  const anchors = new Set<string>()
  for (const part of parts) {
    if (part.anchor) {
      if (anchors.has(part.anchor)) throw Error("Repeated destination " + part.anchor)
      anchors.add(part.anchor)
    }
    if (part.newPage) chapters.push([])
    chapters[chapters.length - 1].push(part)
  }
  for (const part of parts) {
    if (part.to && !anchors.has(part.to)) throw Error("Missing destination " + part.to)
  }
  const paths = new Map<string, string>()
  const documents = chapters.map((items, i) => {
    const path = i ? id + "-page-" + i : id
    if (items[0]?.anchor) paths.set(items[0].anchor, path)
    return { path, items }
  })
  const [first, ...rest] = documents.map(({ path, items }) => documentPart(path, items, paths))
  // Hash the extra documents only when present, preserving earlier receipts.
  return { ...first, ...(calloutHeading ? { calloutHeading } : {}), ...(rest.length ? { related: rest } : {}) }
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

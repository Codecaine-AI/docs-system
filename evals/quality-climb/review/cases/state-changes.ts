import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { type Comparison, block, h, p, table } from "../case"

type Node = InteractiveCanvasDocument["objects"][number]
type Wire = InteractiveCanvasDocument["connections"][number]
type End = Wire["from"]
type Face = "top" | "right" | "bottom" | "left"

function board(id: string, width: number, height: number, objects: Node[], connections: Wire[]) {
  const asset: InteractiveCanvasDocument = {
    schemaVersion: 1, id, mode: "diagram", family: "state-machine", size: { width, height }, objects, connections,
  }
  return block("canvas", { src: id + ".canvas.json" }, undefined, asset)
}

const state = (id: string, text: string, x: number, y: number, width = 120): Node =>
  ({ id, type: "process", text, color: "teal", geometry: { x, y, width, height: 60 } })
const start = (x: number, y: number): Node =>
  ({ id: "start", type: "ellipse", style: { shape: "ellipse" }, text: "", color: "gray", geometry: { x, y, width: 20, height: 20 } })
const at = (objectId: string, anchor: Face, along?: number): End => ({
  objectId, anchor,
  ...(along === undefined ? {} : { position: anchor === "top" ? [along, 0] : anchor === "bottom" ? [along, 1]
    : anchor === "left" ? [0, along] : [1, along] } satisfies Pick<End, "position">),
})
const wire = (id: string, from: End, to: End, label?: string): Wire => ({ id, from, to, ...(label ? { label } : {}) })

function darkroom(choice: boolean) {
  if (!choice) return board("darkroom", 500, 300, [
    start(70, 20),
    state("requested", "Pending", 20, 80),
    state("booked", "Booked", 360, 80),
    state("waitlisted", "Waitlisted", 360, 220),
  ], [
    wire("ask", at("start", "bottom"), at("requested", "top")),
    wire("free", at("requested", "right"), at("booked", "left"), "Approve [day free]"),
    wire("full", at("requested", "bottom"), at("waitlisted", "left"), "Approve [day full]"),
    wire("opens", at("waitlisted", "top"), at("booked", "bottom"), "Place opens"),
  ])
  return board("darkroom", 500, 440, [
    start(110, 20),
    state("requested", "Pending", 60, 80),
    { id: "day", type: "decision", text: "Day full?", color: "blue", style: { shape: "diamond" },
      geometry: { x: 20, y: 200, width: 200, height: 100 } },
    state("booked", "Booked", 360, 220),
    state("waitlisted", "Waitlisted", 60, 360),
  ], [
    wire("ask", at("start", "bottom"), at("requested", "top")),
    wire("approve", at("requested", "bottom"), at("day", "top"), "Approve"),
    wire("free", at("day", "right"), at("booked", "left"), "No"),
    wire("full", at("day", "bottom"), at("waitlisted", "top"), "Yes"),
    wire("opens", at("waitlisted", "right"), at("booked", "bottom"), "Place opens"),
  ])
}

function loans(loop: boolean) {
  return [
    board("seed-loan", 500, loop ? 340 : 300, [
      start(90, 20),
      state("out", "On loan", 20, 80, 160),
      state("back", "Returned", 320, 80, 160),
      state("late", "Overdue", 20, 220, 160),
    ], [
      wire("lend", at("start", "bottom"), at("out", "top")),
      wire("return", at("out", "right"), at("back", "left"), "Return"),
      wire("lapse", at("out", "bottom"), at("late", "top"), "Due date passes"),
      wire("late-return", at("late", "right"), at("back", "bottom"), "Return"),
      ...(loop ? [wire("renew", at("late", "bottom"), at("late", "bottom"), "Renew refused")] : []),
    ]),
    ...(loop ? [] : [p("A renewal request on an overdue loan is refused. The loan stays Overdue.")]),
  ]
}

function kiln(inline: boolean) {
  if (inline) return board("kiln", 540, 220, [
    start(40, 20),
    state("firing", "Firing", 20, 100, 100),
    state("paused", "Paused", 220, 100, 100),
    state("cooling", "Cooling", 420, 100, 100),
  ], [
    wire("light", at("start", "bottom"), at("firing", "top", 0.3)),
    wire("fault", at("firing", "right"), at("paused", "left"), "Fault"),
    wire("repair", at("paused", "bottom"), at("firing", "bottom"), "Repair"),
    wire("abort", at("paused", "right"), at("cooling", "left"), "Abort"),
    wire("peak", at("firing", "top", 0.8), at("cooling", "top"), "Peak held"),
  ])
  return board("kiln", 540, 320, [
    start(150, 20),
    state("firing", "Firing", 100, 80),
    state("cooling", "Cooling", 380, 80, 100),
    state("paused", "Paused", 100, 240),
  ], [
    wire("light", at("start", "bottom"), at("firing", "top")),
    wire("peak", at("firing", "right"), at("cooling", "left"), "Peak held"),
    wire("fault", at("firing", "bottom"), at("paused", "top"), "Fault"),
    wire("repair", at("paused", "left"), at("firing", "left"), "Repair"),
    wire("abort", at("paused", "right"), at("cooling", "bottom"), "Abort"),
  ])
}

function requests(shaped: boolean) {
  const end = (id: string, text: string, x: number, y: number): Node =>
    ({ ...state(id, text, x, y, 160), ...(shaped ? { type: "ellipse", style: { shape: "ellipse" } } : {}) })
  return board("help-request", 500, 300, [
    start(60, 20),
    state("open", "Open", 40, 80),
    state("resolved", "Resolved", 340, 80),
    end("withdrawn", "Withdrawn", 20, 220),
    end("archived", "Archived", 320, 220),
  ], [
    wire("file", at("start", "bottom"), at("open", "top", 0.25)),
    wire("resolve", at("open", "right"), at("resolved", "left"), "Resolve"),
    wire("reopen", at("resolved", "top"), at("open", "top", 0.75), "Reopen"),
    wire("withdraw", at("open", "bottom"), at("withdrawn", "top"), "Withdraw"),
    wire("archive", at("resolved", "bottom"), at("archived", "top"), "7 days pass"),
  ])
}

const pump = board("pump", 500, 300, [
  start(45, 20),
  state("standby", "Standby", 20, 80, 140),
  state("running", "Running", 340, 80, 140),
  state("locked", "Locked out", 340, 220, 140),
  state("priming", "Priming", 20, 220, 140),
], [
  wire("power", at("start", "bottom"), at("standby", "top", 0.25)),
  wire("begin", at("standby", "right"), at("running", "left"), "Start"),
  wire("stop", at("running", "top"), at("standby", "top", 0.75), "Stop"),
  wire("empty", at("running", "bottom"), at("locked", "top"), "Tank empty"),
  wire("refill", at("locked", "left"), at("priming", "right"), "Tank refilled"),
  wire("steady", at("priming", "top"), at("standby", "bottom"), "Pressure steady"),
])

const powerOn = "The pump powers on in Standby."

export const stateChanges: Comparison[] = [
  {
    id: "sc-darkroom-slot", title: "Darkroom bookings at Kestrel Yard",
    question: "A member requests a day that is already full, and the manager approves. Which state does the request enter, and which event moves it to Booked?",
    A: [h("Booking Request States"), darkroom(false)],
    B: [h("Booking Request States"), darkroom(true)],
  },
  {
    id: "sc-seed-loan-renewal", title: "Seed loans at Lowfield Library",
    question: "A borrower asks to renew an overdue loan. Which state is the loan in afterwards, and which event can still move it?",
    A: [h("Seed Loan States"), ...loans(false)],
    B: [h("Seed Loan States"), ...loans(true)],
  },
  {
    id: "sc-kiln-fault", title: "Kiln firings at Brindle Pottery",
    question: "A firing pauses on a fault. Which event returns it to Firing, and which state follows if the potter aborts instead?",
    A: [h("Kiln Firing States"), kiln(false)],
    B: [h("Kiln Firing States"), kiln(true)],
  },
  {
    id: "sc-help-request-end", title: "Help requests at Tern Harbour",
    question: "Which states can a help request never leave?",
    A: [h("Help Request States"), requests(false)],
    B: [h("Help Request States"), requests(true)],
  },
  {
    id: "sc-pump-lockout", title: "The irrigation pump at Wren Hill",
    question: "The pump is locked out. Which events, in order, bring it back to Running?",
    A: [h("Pump Statuses"), p(powerOn), pump],
    B: [
      h("Pump Statuses"), p(powerOn),
      table(["Status", "Event", "Next Status"], [
        ["Standby", "Start", "Running"],
        ["Running", "Stop", "Standby"],
        ["Running", "Tank empty", "Locked out"],
        ["Locked out", "Tank refilled", "Priming"],
        ["Priming", "Pressure steady", "Standby"],
      ]),
    ],
  },
]

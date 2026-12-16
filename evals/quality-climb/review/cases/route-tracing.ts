import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import type { SequenceDocument } from "@codecaine-ai/sequence/schema"
import { type Comparison, type Fragment, block, h, p, table } from "../case"

type Family = NonNullable<InteractiveCanvasDocument["family"]>
type Shape = InteractiveCanvasDocument["objects"][number]
type Wire = InteractiveCanvasDocument["connections"][number]
type Side = "top" | "right" | "bottom" | "left"
type End = [id: string, side: Side, along?: number]

const shape = (type: Shape["type"], color: Shape["color"], style: NonNullable<Shape["style"]>["shape"], tall = 52) =>
  (id: string, text: string, x: number, y: number, width: number, more: Partial<Shape> = {}): Shape =>
    ({ id, type, text, color, style: { shape: style }, geometry: { x, y, width, height: tall }, ...more })

// Each height holds its label without clipping: one line in a step, two in a decision.
const step = shape("process", "blue", "rounded-rect")
const ask = shape("decision", "yellow", "diamond", 112)
const done = shape("ellipse", "green", "ellipse")
const stop = shape("octagon", "red", "octagon", 64)
const phase = shape("predefined-process", "blue", "predefined-process")
const zone = (id: string, text: string, color: Shape["color"], y: number, width: number, height: number): Shape =>
  ({ id, type: "section", text, color, style: { shape: "section" }, geometry: { x: 0, y, width, height } })

// An end names a side. The optional third value moves it along that side, from 0 to 1.
const end = ([objectId, anchor, along]: End): Wire["from"] => ({
  objectId, anchor,
  ...(along === undefined ? {} : { position: anchor === "top" || anchor === "bottom"
    ? [along, anchor === "top" ? 0 : 1] : [anchor === "left" ? 0 : 1, along] }),
})
// `pin` places the label along the wire, from 0 at its start to 1 at its end.
const wire = (id: string, from: End, to: End, label?: string, pin?: number, style?: Wire["style"]): Wire => ({
  id, from: end(from), to: end(to), ...(style ? { style } : {}),
  ...(label ? { label } : {}), ...(pin === undefined ? {} : { labelPosition: { along: pin } }),
})
const down = (from: string, to: string, label?: string) => wire(`${from}-${to}`, [from, "bottom"], [to, "top"], label)

// The embed fits a board with 48px of padding in a frame as wide as the
// column and as tall as the board's aspect ratio. A board at most 344px wide
// draws at full scale in a 500px column. A narrow drawing sits centered on a
// wider board, so the frame is tall enough to show it at that scale.
const FRAME = 440
const PAD = 96
function board(
  id: string, title: string, family: Family, [width, height]: [number, number], objects: Shape[], connections: Wire[],
) {
  const full = Math.max(width, Math.min(FRAME - PAD, Math.round(FRAME * height / (height + PAD))))
  const shift = Math.round((full - width) / 2)
  const doc: InteractiveCanvasDocument = {
    schemaVersion: 1, id, title, mode: "diagram", family, size: { width: full, height },
    objects: objects.map((object) => ({ ...object, geometry: { ...object.geometry, x: object.geometry.x + shift } })),
    connections,
  }
  return block("canvas", { src: `${id}.canvas.json` }, undefined, doc)
}

function keys(drawn: boolean) {
  // Both boards are 384px wide, so both draw at one scale.
  const x = drawn ? 0 : 100
  const spine = [
    step("read", "Read key code", x, 0, 160),
    step("cut", "Cut new blank", x, 84, 160),
    step("test", "Test in lock", x, 168, 160),
    ask("turns", "Key turns?", x + 4, 252, 152),
    done("ready", "Key ready", x, 428, 160),
  ]
  const forward = [down("read", "cut"), down("cut", "test"), down("test", "turns"), down("turns", "ready", "Yes")]
  const intro = p("Dovetail Locks cuts a replacement key from the code on the old key.")
  if (!drawn) {
    return [
      intro,
      board("key-cutting", "Cutting a Replacement Key", "flow", [384, 480], spine,
        [...forward, wire("again", ["turns", "right"], ["cut", "right"], "No")]),
      p("After the third failed test, stop cutting and order a factory key."),
    ]
  }
  return [intro, board("key-cutting", "Cutting a Replacement Key", "flow", [384, 576], [
    ...spine,
    ask("limit", "Third failure?", 232, 252, 152),
    step("order", "Order factory key", 184, 428, 200),
    stop("halt", "Stop", 276, 512, 64),
  ], [
    ...forward,
    wire("failed", ["turns", "right"], ["limit", "left"], "No"),
    wire("again", ["limit", "top"], ["cut", "right"], "No"),
    wire("limit-order", ["limit", "bottom"], ["order", "top", 124 / 200], "Yes"),
    wire("order-halt", ["order", "bottom", 124 / 200], ["halt", "top"]),
  ])]
}

function bags(fan: boolean) {
  const [light, medium, heavy] = ["Shelf", "Locker", "Cellar"]
  return [p("Coldwater Hostel stores each guest bag by its weight."), fan
    ? board("bag-storage", "Storing a Guest Bag", "flow", [344, 352], [
      step("weigh", "Weigh the bag", 92, 0, 160),
      ask("weight", "Bag weight?", 88, 84, 168),
      done("shelf", light, 0, 300, 104),
      done("locker", medium, 120, 300, 104),
      done("cellar", heavy, 240, 300, 104),
    ], [
      down("weigh", "weight"),
      wire("under", ["weight", "left"], ["shelf", "top"], "Under 5 kg", 0.74),
      wire("between", ["weight", "bottom"], ["locker", "top"], "5–20 kg"),
      wire("over", ["weight", "right"], ["cellar", "top"], "Over 20 kg", 0.74),
    ])
    : board("bag-storage", "Storing a Guest Bag", "flow", [344, 488], [
      step("weigh", "Weigh the bag", 0, 0, 160),
      ask("under", "Under 5\u00a0kg?", 0, 84, 160),
      done("shelf", light, 240, 114, 104),
      ask("over", "Over 20\u00a0kg?", 0, 260, 160),
      done("cellar", heavy, 240, 290, 104),
      done("locker", medium, 28, 436, 104),
    ], [
      down("weigh", "under"),
      wire("under-shelf", ["under", "right"], ["shelf", "left"], "Yes"),
      down("under", "over", "No"),
      wire("over-cellar", ["over", "right"], ["cellar", "left"], "Yes"),
      down("over", "locker", "No"),
    ])]
}

function tools(limitsFirst: boolean) {
  const limits = [
    h("Loan Limits"),
    table(["Tool", "Loan limit"], [["Ladder", "7 days"], ["Tile cutter", "3 days"], ["Post digger", "1 day"]]),
  ]
  const route = [
    h("Checking a Return"),
    board("tool-return", "Checking a Returned Tool", "flow", [380, 312], [
      step("count", "Count days out", 0, 0, 160),
      ask("over", "Over limit?", 12, 84, 136),
      step("fee", "Add late fee", 220, 114, 160),
      done("shelve", "Shelve tool", 0, 260, 160),
    ], [
      down("count", "over"),
      wire("late", ["over", "right"], ["fee", "left"], "Yes"),
      down("over", "shelve", "No"),
      wire("rejoin", ["fee", "bottom"], ["shelve", "right"]),
    ]),
  ]
  const intro = p("Saltmarsh Shed lends tools to its members. Each tool has a loan limit.")
  return [intro, ...(limitsFirst ? [...limits, ...route] : [...route, ...limits])]
}

// Neighboring phases differ in color. No phase is blue, so every step keeps its blue fill.
const repair: [id: string, title: string, color: Shape["color"], steps: string[]][] = [
  ["intake", "Intake", "gray", ["Log the violin", "Photograph damage", "Agree on price"]],
  ["repair", "Repair", "violet", ["Remove strings", "Glue the seam", "Clamp for 24 hours"]],
  ["handover", "Handover", "green", ["Fit new strings", "Play test", "Call the owner"]],
]
const WIDE = 256
const TALL = 276
function stage([id, title, color, steps]: typeof repair[number], y: number) {
  const ids = steps.map((_, i) => `${id}-${i + 1}`)
  return {
    first: ids[0], last: ids[2],
    objects: [
      zone(id, title, color, y, WIDE, TALL),
      ...steps.map((text, i) => step(ids[i], text, 24, y + 44 + i * 80, 208, { parentId: id })),
    ],
    wires: [down(ids[0], ids[1]), down(ids[1], ids[2])],
  }
}

// A section title keeps its size on screen when the board shrinks to fit a
// narrow column. A wire into the next phase enters to the right of that title.
const next = (from: { last: string }, to: { first: string }) =>
  wire(`${from.last}-${to.first}`, [from.last, "bottom", 0.8], [to.first, "top", 0.8])

function violin(split: boolean): Fragment[] {
  const intro = p("Rook Lane repairs an open seam on a violin in three phases.")
  if (split) {
    return [
      intro,
      board("violin-phases", "Violin Repair Phases", "flow", [160, 212],
        repair.map(([id, title], i) => phase(id, title, 0, i * 80, 160)),
        [down("intake", "repair"), down("repair", "handover")]),
      ...repair.map((row) => {
        const { objects, wires } = stage(row, 0)
        return board(`violin-${row[0]}`, `${row[1]} Steps`, "flow", [WIDE, TALL], objects, wires)
      }),
    ]
  }
  const stages = repair.map((row, i) => stage(row, i * (TALL + 36)))
  return [intro, board("violin-steps", "Violin Repair Steps", "flow", [WIDE, 3 * TALL + 72],
    stages.flatMap(({ objects }) => objects),
    [...stages.flatMap(({ wires }) => wires), next(stages[0], stages[1]), next(stages[1], stages[2])])]
}

type Line = "sync" | "return"
const services = { machine: "Ticket Machine", fares: "Fare API", ledger: "Pass Ledger", bank: "Bank Link" }
const calls: [from: keyof typeof services, to: keyof typeof services, text: string, line: Line][] = [
  ["machine", "fares", "Top up", "sync"],
  ["fares", "ledger", "Check pass", "sync"],
  ["fares", "bank", "Charge", "sync"],
  ["bank", "fares", "Declined", "return"],
  ["fares", "machine", "Not added", "return"],
]

function passes(numbered: boolean) {
  // A reply draws dashed, as a return does in a Sequence.
  const call = (n: number, from: End, to: End, pin?: number) =>
    wire(`call-${n}`, from, to, `${n} ${calls[n - 1][2]}`, pin, calls[n - 1][3] === "return" ? "dashed" : "solid")
  const owned = [
    zone("stations", "Stations Team", "gray", 0, 344, 116),
    zone("fare-team", "Fares Team", "blue", 220, 344, 248),
    zone("finance", "Finance Team", "green", 572, 344, 116),
    step("machine", services.machine, 168, 48, 164, { parentId: "stations", color: "gray" }),
    step("fares", services.fares, 12, 268, 320, { parentId: "fare-team" }),
    step("ledger", services.ledger, 12, 400, 164, { parentId: "fare-team" }),
    step("bank", services.bank, 168, 620, 164, { parentId: "finance", color: "green" }),
  ]
  // The Fare API is 320px wide. These fractions line a wire up with the box
  // above or below it. Each wire enters a team to the right of the team's title.
  const [ledgerAt, nearAt, midAt, farAt] = [82 / 320, 213 / 320, 238 / 320, 287 / 320]
  const map = (wires: Wire[]) => board("pass-top-up", "Pass Top-Up Services", "system-map", [344, 688], owned, wires)
  const intro = p("Wick Valley Transit riders add credit to a pass at a ticket machine. Three teams own the services behind it.")
  if (numbered) {
    return [intro, map([
      call(1, ["machine", "bottom", 57 / 164], ["fares", "top", nearAt], 0.26),
      call(2, ["fares", "bottom", ledgerAt], ["ledger", "top"]),
      call(3, ["fares", "bottom", nearAt], ["bank", "top", 57 / 164], 0.58),
      call(4, ["bank", "top", 131 / 164], ["fares", "bottom", farAt], 0.25),
      call(5, ["fares", "top", farAt], ["machine", "bottom", 131 / 164], 0.45),
    ])]
  }
  const trace: SequenceDocument = {
    version: 1, id: "declined-top-up", style: {},
    participants: Object.entries(services).map(([id, name]) => ({ id, name, kind: "participant" })),
    items: calls.map(([from, to, text, line], i) => ({ kind: "message", id: `m${i + 1}`, from, to, text, line })),
  }
  return [
    intro,
    map([
      wire("machine-fares", ["machine", "bottom"], ["fares", "top", midAt]),
      wire("fares-ledger", ["fares", "bottom", ledgerAt], ["ledger", "top"]),
      wire("fares-bank", ["fares", "bottom", midAt], ["bank", "top"]),
    ]),
    block("sequence", { src: "declined-top-up.sequence.json" }, undefined, trace),
  ]
}

export const routeTracing: Comparison[] = [
  {
    id: "rt-key-cutting", title: "Key cutting at Dovetail Locks",
    question: "A new key does not turn in the lock. Which step does the cutter repeat, and when must the cutter stop repeating it?",
    A: keys(true), B: keys(false),
  },
  {
    id: "rt-bag-storage", title: "Bag storage at Coldwater Hostel",
    question: "Where does a bag that weighs exactly 20 kg go?",
    A: bags(false), B: bags(true),
  },
  {
    id: "rt-tool-returns", title: "Tool returns at Saltmarsh Shed",
    question: "A tile cutter comes back after 5 days. What must the volunteer do before shelving it?",
    A: tools(false), B: tools(true),
  },
  {
    id: "rt-violin-repairs", title: "Violin repairs at Rook Lane",
    question: "The seam is glued. What is the next step, and which step starts the phase after that?",
    A: violin(false), B: violin(true),
  },
  {
    id: "rt-pass-top-ups", title: "Pass top-ups at Wick Valley Transit",
    question: "A rider sees “Not added” on the ticket machine. Which team owns the service that declined the charge, and which service sent the machine its reply?",
    A: passes(false), B: passes(true),
  },
]

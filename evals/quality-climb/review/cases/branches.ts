import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { tokens } from "@codecaine-ai/design-system"
import type { SequenceDocument } from "@codecaine-ai/sequence/schema"
import { block, type Comparison, h } from "../case"

const { surface, text, link } = tokens.light.color
const { font } = tokens.base

// Scale the type for a 320px reading column. Round up the smallest text for
// legibility and round down the departure line so both destinations fit.
const scale = (size: string) => Number.parseFloat(size) * 480 / 320
const labelSize = Math.ceil(scale(font.size.micro))
const stationSize = scale(font.size["ui-lg"])
const departureSize = Math.floor(scale(font.size["ui-sm"]))

function image(name: string, alt: string, height: number, content: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="${height}" viewBox="0 0 480 ${height}">
    <rect width="480" height="${height}" fill="${surface.panel}"/>
    <g font-family="${font.family.sans}" font-size="${labelSize}" fill="${text.ink}">${content}</g>
  </svg>`
  return block("image", { src: `./assets/images/${name}.svg`, alt }, undefined,
    "data:image/svg+xml," + encodeURIComponent(svg))
}

function board(state: string, message: string, y: number) {
  return `<g transform="translate(12 ${y})">
    <text y="18" font-weight="${font.weight.semibold}">${state}</text>
    <rect y="30" width="456" height="100" rx="8" fill="${text.ink}"/>
    <g fill="${text["on-solid"]}">
      <text x="18" y="62" font-weight="${font.weight.bold}" font-size="${stationSize}">Oak Park</text>
      <text x="438" y="62" text-anchor="end" font-size="${stationSize}">08:15</text>
      <path d="M18 78H438" stroke="currentColor" color="${text.muted}"/>
      <text x="18" y="111" font-size="${departureSize}">${message}</text>
    </g>
  </g>`
}

function flow(id: string, objects: InteractiveCanvasDocument["objects"], connections: InteractiveCanvasDocument["connections"]) {
  const asset: InteractiveCanvasDocument = {
    schemaVersion: 1, id, mode: "diagram", family: "flow", size: { width: 550, height: 480 }, objects, connections,
  }
  return block("canvas", { src: id + ".canvas.json" }, undefined, asset)
}

function step(id: string, text: string, x: number, y: number, width: number): InteractiveCanvasDocument["objects"][number] {
  return { id, text, type: "process", color: "teal", geometry: { x, y, width, height: 56 } }
}

function decision(id: string, text: string, y: number): InteractiveCanvasDocument["objects"][number] {
  return {
    id, text, type: "decision", color: "blue", style: { shape: "diamond" },
    geometry: { x: 12, y, width: 216, height: 112 },
  }
}

function down(from: string, to: string, label?: string): InteractiveCanvasDocument["connections"][number] {
  return {
    id: from + "-" + to, ...(label ? { label } : {}),
    from: { objectId: from, anchor: "bottom" }, to: { objectId: to, anchor: "top" },
  }
}

function yes(from: string, to: string): InteractiveCanvasDocument["connections"][number] {
  return {
    id: from + "-" + to, label: "Yes",
    from: { objectId: from, anchor: "right" }, to: { objectId: to, anchor: "left" },
  }
}

const refunds = flow("refund-window", [
  decision("day", "≥ 24 hours?", 12),
  step("full", "100% refund", 308, 40, 156),
  decision("hours", "≥ 2 hours?", 196),
  step("half", "50% refund", 308, 224, 156),
  step("none", "0% refund", 42, 380, 156),
], [
  yes("day", "full"), down("day", "hours", "No"),
  yes("hours", "half"), down("hours", "none", "No"),
])

const claim = flow("receipt-claim", [
  step("open", "Open claim", 24, 12, 192),
  step("number", "Enter receipt number", 4, 108, 232),
  decision("photo", "Add photo?", 204),
  step("attach", "Attach photo", 294, 232, 184),
  step("submit", "Select Submit", 24, 388, 192),
], [
  down("open", "number"), down("number", "photo"),
  yes("photo", "attach"), down("photo", "submit", "No"),
  { id: "attached", from: { objectId: "attach", anchor: "bottom" }, to: { objectId: "submit", anchor: "right" } },
])

const scans: SequenceDocument = {
  version: 1, id: "morning-scans", style: {},
  participants: [
    { id: "scanner", name: "Scanner", kind: "participant" },
    { id: "count", name: "Daily count", kind: "participant" },
  ],
  items: [
    { id: "first", kind: "message", from: "scanner", to: "count", line: "sync", text: "08:02 · T7" },
    { id: "one", kind: "message", from: "count", to: "scanner", line: "return", text: "Counted" },
    { id: "second", kind: "message", from: "scanner", to: "count", line: "sync", text: "08:05 · T9" },
    { id: "two", kind: "message", from: "count", to: "scanner", line: "return", text: "Counted" },
    { id: "third", kind: "message", from: "scanner", to: "count", line: "sync", text: "08:11 · T7" },
    { id: "repeat", kind: "message", from: "count", to: "scanner", line: "return", text: "Repeat skipped" },
  ],
}

export const branches: Comparison[] = [
  {
    id: "oak-park-departures",
    title: "Oak Park station",
    question: "What changes on the display when the connection drops? What stays visible?",
    A: [
      image("oak-park", "Oak Park and 08:15 stay visible. Offline, Connection lost replaces the 08:20 Hill Road and 08:35 Lake End departures.",
        296, board("Online", "08:20  Hill Road     ·     08:35  Lake End", 10) + board("Offline", "Connection lost", 154)),
    ],
    B: [
      block("component-tree", {
        nodes: [{ text: "Station display", nodes: [
          { text: "Station name · Oak Park" },
          { text: "Clock · 08:15" },
          { text: "Online", kind: "branch", nodes: [
            { text: "08:20 Hill Road" }, { text: "08:35 Lake End" },
          ] },
          { text: "Offline", kind: "branch", nodes: [{ text: "Connection lost" }] },
        ] }],
      }),
    ],
  },
  {
    id: "bike-pickup-window",
    title: "Bike hire cancellations",
    question: "How much does a rider get back if they cancel exactly two hours before pickup?",
    A: [
      block("process-outline", { steps: [{ text: "Time Until Pickup at Cancellation", steps: [
        { text: "If 24 hours or more remain", steps: [{ text: "Refund 100%." }] },
        { text: "If at least 2 but less than 24 hours remain", steps: [{ text: "Refund 50%." }] },
        { text: "If less than 2 hours remain", steps: [{ text: "Refund 0%." }] },
      ] }] }),
    ],
    B: [h("Time Until Pickup at Cancellation"), refunds],
  },
  {
    id: "dough-fold-schedule",
    title: "Morning dough batch",
    question: "The first fold ends at 9:10. When can the second fold and shaping each start?",
    A: [
      block("process-outline", { steps: [{ text: "Dough Schedule", steps: [
        { text: "9:10 · Finish the first fold. Rest for 20 minutes." },
        { text: "9:30 · Start the second fold. Fold for 5 minutes." },
        { text: "9:35 · Rest for 25 minutes." },
        { text: "10:00 · Start shaping." },
      ] }] }),
    ],
    B: [
      image("dough-timing", "First fold ends at 9:10. Rest 20 minutes. Fold again from 9:30 to 9:35. Rest 25 minutes. Start shaping at 10:00.",
        204, `<g text-anchor="middle">
          <text x="24" y="28" text-anchor="start">First fold ends</text>
          <text x="454" y="28" text-anchor="end">Shaping starts</text>
          <path d="M25 44V102 M197 68V144 M240 68V144 M455 44V102" stroke="${text.ink}" stroke-width="2"/>
          <rect x="25" y="70" width="172" height="42" fill="${link}"/>
          <rect x="197" y="70" width="43" height="42" fill="${text.ink}"/>
          <rect x="240" y="70" width="215" height="42" fill="${link}"/>
          <g fill="${text["on-solid"]}">
            <text x="111" y="97">Rest 20 min</text>
            <text x="348" y="97">Rest 25 min</text>
          </g>
          <text x="25" y="137" text-anchor="start">9:10</text>
          <text x="188" y="137" text-anchor="end">9:30</text>
          <text x="249" y="137" text-anchor="start">9:35</text>
          <text x="455" y="137" text-anchor="end">10:00</text>
          <path d="M197 144H240" stroke="${text.ink}" stroke-width="2"/>
          <text x="219" y="174" font-weight="${font.weight.semibold}">Second fold · 5 min</text>
        </g>`),
    ],
  },
  {
    id: "nursery-daily-count",
    title: "Nursery tray count",
    question: "Why did three scans add only two trays to the daily count?",
    A: [
      h("Count Each Tray ID Once per Day"),
      block("sequence", { src: "morning-scans.sequence.json" }, undefined, scans),
    ],
    B: [
      block("process-outline", { steps: [{ text: "Count Each Tray ID Once per Day", steps: [
        { text: "Tray T7", steps: [{ text: "08:02 · Counted" }, { text: "08:11 · Repeat skipped" }] },
        { text: "Tray T9", steps: [{ text: "08:05 · Counted" }] },
      ] }] }),
    ],
  },
  {
    id: "claim-receipt-photo",
    title: "Receipt claims",
    question: "How do you submit a claim without a receipt photo?",
    A: [claim],
    B: [
      block("process-outline", { steps: [{ text: "Submit a Claim", steps: [
        { text: "Open the claim." },
        { text: "Enter the receipt number." },
        { text: "If you want to include a photo", steps: [{ text: "Attach the receipt photo." }] },
        { text: "Select Submit." },
      ] }] }),
    ],
  },
]

import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { tokens } from "@codecaine-ai/design-system"
import type { SequenceDocument } from "@codecaine-ai/sequence/schema"
import { type Comparison, block, p } from "../case"

const crew = [["jo", "Jo", "pilot"], ["kit", "Kit", "dispatcher"], ["rae", "Rae", "dockmaster"]] as const
type Sender = typeof crew[number][0]
function exchange(id: string, repeat: boolean, messages: [Sender, Sender, string, "sync" | "return" | "async"][]) {
  const doc: SequenceDocument = {
    version: 1, id, style: {},
    participants: crew.map(([id, name, role]) => ({ id, name: repeat ? `${name} (${role})` : name, kind: "participant" })),
    items: messages.map(([from, to, text, line], i) => ({ kind: "message", id: `m${i}`, from, to, text, line })),
  }
  return block("sequence", { src: `${id}.sequence.json` }, undefined, doc)
}

function mooring(repeat: boolean) {
  return [
    ...(repeat ? [] : [p("Jo (pilot) · Kit (dispatcher) · Rae (dockmaster)")]),
    exchange("arrival", repeat, [
      ["jo", "kit", "Request berth", "sync"],
      ["kit", "jo", "Boat length?", "return"],
      ["jo", "kit", "12 metres", "async"],
      ["kit", "rae", "Check pier 2", "sync"],
      ["rae", "kit", "Pier full", "return"],
      ["kit", "jo", "Hold offshore", "async"],
      ["jo", "kit", "Holding", "async"],
      ["kit", "rae", "Check pier 5", "async"],
    ]),
    exchange("clearance", repeat, [
      ["rae", "kit", "Pier 5 open", "async"],
      ["kit", "jo", "Use pier 5", "async"],
      ["jo", "kit", "Approaching", "async"],
      ["kit", "rae", "Send crew", "sync"],
      ["rae", "kit", "Crew ready", "return"],
      ["kit", "jo", "Dock now", "async"],
    ]),
  ]
}

function lanterns(above: boolean) {
  const blocker = "Rigging needs a lift permit"
  return [
    ...(above ? [p(blocker + ".")] : []),
    block("workflow-tree", {
      lanes: [{ id: "hall", label: "Hall" }, { id: "lights", label: "Lights" }],
      nodes: [
        { id: "plan", lane: "hall", parents: [], status: "done", title: "Mark the Lantern Positions", points: [] },
        { id: "rig", lane: "lights", parents: ["plan"], status: "active",
          title: above ? "Rig the Lanterns" : "Rig the Lanterns · " + blocker, points: ["Hang six lanterns over the stage."] },
        { id: "wire", lane: "hall", parents: ["plan"], status: "done",
          title: "Test the Power Supply", points: ["Both circuits passed."] },
        { id: "show", lane: "hall", parents: ["rig", "wire"], status: "planned",
          title: "Start the Light Show", points: [] },
      ],
    }),
  ]
}

function passes(draw: boolean) {
  const chart: InteractiveCanvasDocument = {
    schemaVersion: 1, id: "pass", mode: "diagram", family: "flow",
    objects: [
      { id: "held", type: "process", text: "Held", color: "blue", geometry: { x: 10, y: 10, width: 124, height: 56 } },
      { id: "issued", type: "process", text: "Issued", color: "teal", geometry: { x: 310, y: 10, width: 124, height: 56 } },
      { id: "used", type: "process", text: "Used", color: "teal", geometry: { x: 310, y: 194, width: 124, height: 56 } },
    ],
    connections: [
      { id: "pay", label: "Pay", from: { objectId: "held", anchor: "right" }, to: { objectId: "issued", anchor: "left" } },
      { id: "scan", label: "Scan", from: { objectId: "issued", anchor: "bottom" }, to: { objectId: "used", anchor: "top" } },
    ],
  }
  if (draw) chart.connections.push({
    id: "reject", style: "dashed", label: "Scan rejected",
    from: { objectId: "held", anchor: "bottom" }, to: { objectId: "used", anchor: "left" },
  })
  return [
    block("canvas", { src: "pass.canvas.json" }, undefined, chart),
    ...(draw ? [] : [p("A scan from Held to Used is rejected.")]),
  ]
}

const { surface, text, fill, link } = tokens.light.color
const { font, radius } = tokens.base
function figure(id: string, alt: string, height: number, content: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="460" height="${height}" viewBox="0 0 460 ${height}">
    <rect width="100%" height="100%" fill="${surface.panel}"/>
    <g font-family="${font.family.sans}" font-size="${font.size.reading}" fill="${text.ink}" text-anchor="middle">${content}</g>
  </svg>`
  return block("image", { src: `./assets/images/${id}.svg`, alt }, undefined, "data:image/svg+xml," + encodeURIComponent(svg))
}

function records(key: boolean) {
  const rows = ["Sketch", "Invoice", "Review"].map((name, i) => {
    const optional = i === 0
    return `<g transform="translate(0 ${36 + i * 74})">
      <rect x="12" y="-23" width="116" height="46" rx="${radius.base}" fill="${fill.accent}"/>
      <text x="70" y="6" font-weight="bold">${name}</text>
      <path d="M128 0H322" stroke="${link}" stroke-width="2" stroke-dasharray="${optional ? "7 5" : "none"}"/>
      <path d="M320 -5L331 0L320 5Z" fill="${link}"/>
      ${key ? "" : `<text x="226" y="-8">${optional ? "Optional" : "Required"}</text>`}
    </g>`
  }).join("")
  return figure("studio", "A sketch can omit the project link. Invoices and reviews require it.", key ? 266 : 220, `
    ${rows}
    <rect x="331" y="13" width="117" height="194" rx="${radius.base}" fill="${fill.accent}"/>
    <text x="389" y="116" font-weight="bold">Project</text>
    ${key ? `<path d="M38 238h54" stroke="${link}" stroke-width="2" stroke-dasharray="7 5"/>
      <text x="149" y="244">Optional</text>
      <path d="M249 238h54" stroke="${link}" stroke-width="2"/>
      <text x="366" y="244">Required</text>` : ""}
  `)
}

function dye(separate: boolean) {
  const stages = ["Soak", "Rinse", "Hang"]
  return figure("indigo", "Soak for 45 minutes, then rinse for 3 minutes before hanging.", separate ? 178 : 110, `
    <path d="M55 66H405" stroke="${link}" stroke-width="2"/>
    ${[55, 230, 405].map((x, i) => `<circle cx="${x}" cy="66" r="7" fill="${link}"/>
      <text x="${x}" y="32" font-weight="bold">${stages[i]}</text>
      ${i ? `<path d="M${x - 21} 60l10 6-10 6Z" fill="${link}"/>` : ""}
      ${separate ? `<text x="${x}" y="115">${stages[i]}</text>` : ""}`).join("")}
    <g transform="translate(0 ${separate ? 68 : 0})">
      ${separate ? `<path d="M55 66H405M55 59v14M230 59v14M405 59v14" stroke="${link}" stroke-width="2"/>` : ""}
      <text x="142" y="96">45 min</text><text x="318" y="96">3 min</text>
    </g>
  `)
}

export const diagramReading: Comparison[] = [
  {
    id: "dr-pier-five-reply", title: "A berth at North Quay",
    question: "Which crew role answers the request to check pier 5, and which role passes the news to the pilot?",
    A: mooring(true), B: mooring(false),
  },
  {
    id: "dr-lantern-rigging", title: "Lantern night at Bell Hall",
    question: "With the rows closed, which job is holding up the light show, and what does it need?",
    A: lanterns(false), B: lanterns(true),
  },
  {
    id: "dr-gallery-pass", title: "Glasswing Gallery passes",
    question: "Can a scan take a pass straight from Held to Used? Which action must happen first?",
    A: passes(true), B: passes(false),
  },
  {
    id: "dr-studio-records", title: "Finch Studio records",
    question: "Which record can the studio save before it creates a project?",
    A: [records(true)], B: [records(false)],
  },
  {
    id: "dr-indigo-bath", title: "Indigo scarves at Reed Mill",
    question: "How many minutes after soaking starts should the dyer start rinsing, and when should the scarf go on the line?",
    A: [dye(false)], B: [dye(true)],
  },
]

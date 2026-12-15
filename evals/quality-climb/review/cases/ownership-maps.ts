import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { type Comparison, block, bullet, p, table } from "../case"

type Family = NonNullable<InteractiveCanvasDocument["family"]>
type Shape = InteractiveCanvasDocument["objects"][number]
type Wire = InteractiveCanvasDocument["connections"][number]
type Side = "top" | "right" | "bottom" | "left"

// The inline viewer adds 48px of air on each side of the drawing. The frame
// takes the same shape, so a narrow column spends its width on the labels.
const AIR = 96

// Every board declares its native family.
function board(id: string, family: Family, objects: Shape[], connections: Wire[]) {
  const right = Math.max(...objects.map(({ geometry }) => geometry.x + geometry.width))
  const bottom = Math.max(...objects.map(({ geometry }) => geometry.y + geometry.height))
  const left = Math.min(...objects.map(({ geometry }) => geometry.x))
  const top = Math.min(...objects.map(({ geometry }) => geometry.y))
  const asset: InteractiveCanvasDocument = {
    schemaVersion: 1, id, mode: "diagram", family,
    size: { width: right - left + AIR, height: bottom - top + AIR }, objects, connections,
  }
  return block("canvas", { src: id + ".canvas.json" }, undefined, asset)
}

function box(id: string, text: string, color: Shape["color"], x: number, y: number, width: number, parentId?: string, height = 56): Shape {
  return {
    id, text, color, type: "rectangle", style: { shape: "rounded-rect" },
    geometry: { x, y, width, height }, ...(parentId ? { parentId } : {}),
  }
}

function zone(id: string, text: string, color: Shape["color"], geometry: Shape["geometry"], parentId?: string): Shape {
  return { id, text, color, geometry, type: "section", style: { shape: "section" }, ...(parentId ? { parentId } : {}) }
}

function wire(from: string, to: string, label?: string, sides: [Side, Side] = ["bottom", "top"]): Wire {
  return {
    id: from + "-" + to, ...(label ? { label } : {}),
    from: { objectId: from, anchor: sides[0] }, to: { objectId: to, anchor: sides[1] },
  }
}

// Two half-width boxes sit beside each other, over or under a full-width box.
// Each wire meets the wide box in line with its half-width box, so it runs straight.
const LEFT = 76 / 328
function drop(from: string, to: string, at: number, wide: "from" | "to", label?: string): Wire {
  return {
    id: from + "-" + to, ...(label ? { label } : {}),
    from: wide === "from" ? { objectId: from, position: [at, 1] } : { objectId: from, anchor: "bottom" },
    to: wide === "to" ? { objectId: to, position: [at, 0] } : { objectId: to, anchor: "top" },
  }
}

// Seed bank requests: the exact service names sit in a table under the map or in its boxes.
const seedParts = [
  ["counter", "Counter", "wren", "takes the seed request from the grower.", 12, 12, 328],
  ["matcher", "Matcher", "heron", "finds a packet in stock and reserves it.", 12, 168, 328],
  ["ledger", "Ledger", "finch", "stores each reservation.", 12, 324, 152],
  ["notifier", "Notifier", "swift", "emails the grower when the packet is ready for pickup.", 188, 324, 152],
] as const

function seeds(named: boolean) {
  return [
    board("seeds", "system-map",
      seedParts.map(([id, role, service, , x, y, width]) =>
        box(id, named ? `${role}\n${service}` : role, id === "ledger" ? "green" : "blue", x, y, width, undefined, 72)),
      [
        wire("counter", "matcher", "Seed request"),
        drop("matcher", "ledger", LEFT, "from", "Reservation"),
        drop("matcher", "notifier", 1 - LEFT, "from", "Notice"),
      ]),
    ...(named ? [] : [table(["Role", "Service"], seedParts.map(([, role, service]) => [role, service]))]),
    ...seedParts.map(([, role, , duty]) => bullet(`${role} ${duty}`)),
  ]
}

// Campsite reports: each arrow follows the data or starts at the part that asks for it.
function stays(byData: boolean) {
  const pull = (holder: string, taker: string, data: string) =>
    byData ? wire(holder, taker, data + ", pulled") : wire(taker, holder, "Pulls " + data.toLowerCase(), ["top", "bottom"])
  return [
    p(byData ? "Each arrow points the way the data moves." : "Each arrow starts at the part that makes the request."),
    board("stays", "system-map", [
      zone("campsite", "Campsite", "blue", { x: 12, y: 12, width: 264, height: 400 }),
      box("gate", "Gate", "blue", 44, 68, 200, "campsite"),
      box("log", "Stay log", "blue", 44, 196, 200, "campsite"),
      box("export", "Export job", "blue", 44, 324, 200, "campsite"),
      zone("office", "Park office", "orange", { x: 12, y: 500, width: 264, height: 136 }),
      box("dashboard", "Dashboard", "orange", 44, 556, 200, "office"),
    ], [
      wire("gate", "log", byData ? "Stays, pushed" : "Pushes stays"),
      pull("log", "export", "Stays"),
      pull("export", "dashboard", "Night counts"),
    ]),
  ]
}

// Tram depot: the limit sits on the wash bay or in a sentence under the map.
function wash(onMap: boolean) {
  return [
    board("wash", "system-map", [
      box("line4", "Line 4", "gray", 12, 12, 152),
      box("line9", "Line 9", "gray", 188, 12, 152),
      box("queue", "Wash queue", "yellow", 12, 124, 328),
      box("controller", "Yard controller", "blue", 12, 264, 328),
      box("bay", onMap ? "Wash bay: 2 trams at once" : "Wash bay", "teal", 12, 404, 328),
    ], [
      drop("line4", "queue", LEFT, "to"),
      drop("line9", "queue", 1 - LEFT, "to"),
      wire("queue", "controller", "Next tram"),
      wire("controller", "bay", "Starts wash"),
    ]),
    ...(onMap ? [] : [p("The wash bay takes 2 trams at once.")]),
  ]
}

// A tree in two columns. Each parent sits over its children, and each trunk
// runs down the outer edge, so five leaves stay readable in a narrow column.
function tree(id: string, root: string, branches: [string, string[]][]) {
  const objects: Shape[] = [box("root", root, "blue", 80, 12, 200)]
  const wires: Wire[] = []
  branches.forEach(([parent, children], column) => {
    const left = column === 0
    const key = "p" + column
    objects.push(box(key, parent, "teal", left ? 12 : 188, 116, 160))
    wires.push(wire("root", key))
    children.forEach((child, row) => {
      const leaf = key + "c" + row
      objects.push(box(leaf, child, "gray", left ? 52 : 188, 220 + row * 80, 120))
      wires.push({
        id: key + "-" + leaf,
        from: { objectId: key, position: [left ? 0.1 : 0.9, 1] },
        to: { objectId: leaf, anchor: left ? "left" : "right" },
      })
    })
  })
  return board(id, "hierarchy", objects, wires)
}

// Tide table code: the same folders as a file tree or a hierarchy board.
const tide: [string, string[]][] = [
  ["tables/", ["heights.ts", "ports.ts", "times.ts"]],
  ["alerts/", ["email.ts", "sms.ts"]],
]

// Planetarium systems: two teams own two systems each, and one system uses a system of the other team.
const teams: [string, string[]][] = [
  ["Shows team", ["Projector", "Schedule"]],
  ["Visitors team", ["Tickets", "Shop"]],
]

function teamMap() {
  const colors = ["teal", "orange"] as const
  return board("team-map", "system-map", [
    zone("page-frame", "Vega Planetarium", "white", { x: 12, y: 12, width: 296, height: 588 }),
    ...teams.flatMap(([team, systems], i) => [
      zone("team" + i, team, colors[i], { x: 36, y: 68 + i * 264, width: 248, height: 216 }, "page-frame"),
      ...systems.map((name, row) => box(`s${i}${row}`, name, colors[i], 60, 124 + i * 264 + row * 80, 200, "team" + i)),
    ]),
  ], [wire("s10", "s01", "Uses", ["top", "bottom"])])
}

export const ownershipMaps: Comparison[] = [
  {
    id: "om-seed-requests", title: "Requests at Alder Seed Bank",
    question: "A grower gets no pickup email. Which service sends that email, and which service passes it the notice?",
    A: seeds(false), B: seeds(true),
  },
  {
    id: "om-campsite-counts", title: "Stay reports at Fell Campsite",
    question: "Which data crosses from the campsite to the park office, and which campsite part hands it over?",
    A: stays(false), B: stays(true),
  },
  {
    id: "om-tram-wash", title: "Tram washes at Holm Depot",
    question: "Two line 4 trams are in the wash bay. Can a line 9 tram start its wash now, and where does it wait if not?",
    A: wash(false), B: wash(true),
  },
  {
    id: "om-tide-folders", title: "Tide table code",
    question: "Which folder holds ports.ts, and which files sit beside it?",
    A: [block("file-tree", { entries: tide.flatMap(([folder, names]) => names.map(name => ({ path: `tide-app/${folder}${name}` }))) })],
    B: [tree("tide", "tide-app/", tide)],
  },
  {
    id: "om-planetarium-systems", title: "Systems at Vega Planetarium",
    question: "Which team owns the schedule, and which system of the other team depends on it?",
    A: [teamMap()],
    B: [tree("team-tree", "Vega Planetarium", teams), p("Tickets uses the schedule.")],
  },
]

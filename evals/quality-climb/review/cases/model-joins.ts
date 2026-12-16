import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { type Comparison, block, p } from "../case"

type Card = InteractiveCanvasDocument["objects"][number]
type Wire = InteractiveCanvasDocument["connections"][number]
type Count = "1" | "0..1" | "0..*" | "1..*"
// A name that ends in "?" is an optional field.
type Row = [name: string, type: string, key?: "PK" | "FK" | "PK FK"]
type End = [card: string, row: string, count: Count]

// A card's stored size is the size Canvas lays out for its rows.
function entity(id: string, x: number, y: number, width: number, height: number, rows: Row[]): Card {
  return {
    id, type: "entity", text: id, color: "gray", geometry: { x, y, width, height },
    rows: rows.map(([field, type, key]) => {
      const name = field.replace("?", "")
      return { id: name, name, type, ...(key ? { key } : {}), ...(field === name ? {} : { optional: true }) }
    }),
  }
}

// Each end names its row and its count. Both ends use one side of the cards.
function relation(id: string, [from, fromRow, fromCount]: End, [to, toRow, toCount]: End, side: "left" | "right", label?: string): Wire {
  return {
    id, arrow: "none", style: "solid", ...(label ? { label } : {}),
    cardinality: { from: fromCount, to: toCount },
    from: { objectId: from, rowId: fromRow, anchor: side },
    to: { objectId: to, rowId: toRow, anchor: side },
  }
}

// width and height are the painted extent, with its top-left corner at 0,0.
// Every board gets one frame width, so both versions draw at one scale. The
// frame is narrow, so the cards stay readable in a 320px column.
const FRAME = { width: 340, height: 344 }
function board(
  id: string, title: string, width: number, height: number, cards: Card[], connections: Wire[],
  cardinalityNotation: "text" | "crows-foot" = "crows-foot",
) {
  const size = { width: Math.max(width, FRAME.width), height: Math.max(height, FRAME.height) }
  const dx = (size.width - width) / 2, dy = (size.height - height) / 2
  const objects = cards.map((card) => ({ ...card, geometry: { ...card.geometry, x: card.geometry.x + dx, y: card.geometry.y + dy } }))
  const doc: InteractiveCanvasDocument = {
    schemaVersion: 1, id, title, mode: "diagram", family: "data-model", cardinalityNotation, size, objects, connections,
  }
  return block("canvas", { src: `${id}.canvas.json` }, undefined, doc)
}

function bins(text: boolean) {
  return [
    p("The workshop keeps small parts in labelled bins."),
    board("bins", "Shelves and Parts Bins", 264, 316, [
      entity("Shelf", 40, 0, 160, 100, [["id", "uuid", "PK"], ["aisle", "text"]]),
      entity("Bin", 40, 160, 180, 156, [
        ["id", "uuid", "PK"], ["inside_id?", "uuid", "FK"], ["shelf_id", "uuid", "FK"], ["label", "text"],
      ]),
    ], [
      relation("nest", ["Bin", "inside_id", "0..*"], ["Bin", "id", "0..1"], "right"),
      relation("place", ["Bin", "shelf_id", "0..*"], ["Shelf", "id", "1"], "left"),
    ], text ? "text" : "crows-foot"),
  ]
}

function entries(between: boolean) {
  const y = between ? { Entry: 180, Swimmer: 340 } : { Swimmer: 180, Entry: 368 }
  return [
    p("The club records which swimmers race in each heat."),
    board("entries", "Heats, Swimmers and Entries", 280, 468, [
      entity("Heat", 40, 0, 180, 128, [["id", "uuid", "PK"], ["stroke", "text"], ["starts_at", "time"]]),
      entity("Swimmer", 40, y.Swimmer, 160, 128, [["id", "uuid", "PK"], ["name", "text"], ["squad", "text"]]),
      entity("Entry", 40, y.Entry, 200, 100, [["heat_id", "uuid", "PK FK"], ["swimmer_id", "uuid", "PK FK"]]),
    ], [
      relation("races", ["Entry", "heat_id", "1..*"], ["Heat", "id", "1"], "right"),
      relation("swims", ["Entry", "swimmer_id", "0..*"], ["Swimmer", "id", "1"], "left"),
    ]),
  ]
}

function seats(explain: boolean) {
  return [
    p("The school lets a musician play in more than one ensemble."),
    board("seats", "Musicians, Ensembles and Seats", 280, 508, [
      entity("Musician", 40, 0, 180, 128, [["id", "uuid", "PK"], ["name", "text"], ["joined_on", "date"]]),
      entity("Seat", 40, 180, 200, 156, [
        ["id", "uuid", "PK"], ["musician_id", "uuid", "FK"], ["ensemble_id", "uuid", "FK"], ["starts_on", "date"],
      ]),
      entity("Ensemble", 40, 380, 180, 128, [["id", "uuid", "PK"], ["name", "text"], ["formed_on", "date"]]),
    ], [
      relation("plays", ["Seat", "musician_id", "0..*"], ["Musician", "id", "1"], "right"),
      relation("fills", ["Seat", "ensemble_id", "0..*"], ["Ensemble", "id", "1"], "left"),
    ]),
    ...(explain ? [p("Each Seat row pairs one musician with one ensemble.")] : []),
  ]
}

function runs(label: boolean) {
  // A label chip is wider than the bare wire, so the labelled board is wider.
  const x = label ? 70 : 40
  return [
    p("A van run moves food crates between pantries."),
    board("runs", "Pantries and Van Runs", label ? 340 : 280, 336, [
      entity("Pantry", x, 0, 160, 128, [["id", "uuid", "PK"], ["name", "text"], ["town", "text"]]),
      entity("Run", x, 180, 200, 156, [
        ["id", "uuid", "PK"], ["pickup_id", "uuid", "FK"], ["dropoff_id?", "uuid", "FK"], ["van", "text"],
      ]),
    ], [
      relation("pickup", ["Run", "pickup_id", "0..*"], ["Pantry", "id", "1"], "left", label ? "pickup" : undefined),
      relation("dropoff", ["Run", "dropoff_id", "0..*"], ["Pantry", "id", "0..1"], "right", label ? "dropoff" : undefined),
    ]),
  ]
}

function repairs(keysOnly: boolean) {
  const keys: Row[] = [["id", "string", "PK"], ["clock_id", "string", "FK"]]
  const detail: Row[] = [["fault", "string"], ["quote?", "number"], ["collected_on", "string | null"]]
  return [
    p("The shop opens one repair record each time a clock comes in."),
    board("repairs", "Clocks and Repairs", keysOnly ? 220 : 320, keysOnly ? 280 : 364, [
      entity("Clock", 0, 0, 160, 128, [["id", "string", "PK"], ["owner", "string"], ["maker", "string"]]),
      keysOnly ? entity("Repair", 0, 180, 180, 100, keys) : entity("Repair", 0, 180, 280, 184, [...keys, ...detail]),
    ], [relation("job", ["Repair", "clock_id", "0..*"], ["Clock", "id", "1"], "right")]),
    block("state-shape", {
      name: "Repair",
      source: { path: "src/repair.ts", symbol: "Repair" },
      fields: [
        { name: "id", type: "string", description: "Ticket number written on the clock's tag." },
        { name: "clock_id", type: "string", description: "Set at check-in and never changed." },
        { name: "fault", type: "string", description: "The customer's words at check-in." },
        { name: "quote", type: "number", required: false, description: "Price in pounds. Left out until a repairer prices the job." },
        { name: "collected_on", type: "string | null", description: "Collection date. It is null while the clock is in the shop." },
      ],
      example: JSON.stringify({ id: "R-118", clock_id: "C-42", fault: "Broken mainspring", collected_on: null }),
    }),
  ]
}

export const modelJoins: Comparison[] = [
  {
    id: "mj-bin-nesting", title: "Parts bins at Otter Workshop",
    question: "How many bins can one bin sit inside, and how many bins can sit inside it?",
    A: bins(true), B: bins(false),
  },
  {
    id: "mj-heat-entry", title: "Heats at Pike Reach Swim Club",
    question: "Swimmer 12 joins heat 3. Which record gets the new row, and which two fields identify that row?",
    A: entries(false), B: entries(true),
  },
  {
    id: "mj-ensemble-seat", title: "Ensembles at Fennel Yard Music School",
    question: "Two musicians play in one ensemble and started on different dates. Which record and field hold each start date?",
    A: seats(true), B: seats(false),
  },
  {
    id: "mj-crate-run", title: "Crate runs at Wicket Lane Pantries",
    question: "Can a run be saved with a pickup pantry and no dropoff pantry? Can it be saved with a dropoff pantry and no pickup pantry?",
    A: runs(false), B: runs(true),
  },
  {
    id: "mj-clock-repair", title: "Repairs at Lantern Clockworks",
    question: "A repair has no quote key and its collected_on is null. Has the job been priced, where is the clock, and which record holds the owner's name?",
    A: repairs(false), B: repairs(true),
  },
]

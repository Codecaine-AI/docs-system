import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { type Comparison, type Fragment, block, bullet, p } from "../case"

type Card = InteractiveCanvasDocument["objects"][number]
type Row = NonNullable<Card["rows"]>[number]
type Link = InteractiveCanvasDocument["connections"][number]
type Count = NonNullable<NonNullable<Link["cardinality"]>["from"]>
type Notation = NonNullable<InteractiveCanvasDocument["cardinalityNotation"]>
type Side = "left" | "right"

const pk: Row = { id: "id", name: "id", type: "uuid", key: "PK" }
const fk = (name: string, optional = false): Row =>
  ({ id: name, name, type: "uuid", key: "FK", ...(optional ? { optional: true } : {}) })
const field = (name: string, type: string): Row => ({ id: name, name, type })

// A card draws at the size of its rows: a 36px head, 28px per row and 8px of padding.
const card = (id: string, text: string, x: number, y: number, width: number, rows: Row[]): Card =>
  ({ id, type: "entity", text, geometry: { x, y, width, height: 44 + 28 * rows.length }, rows })

// Each link runs from a foreign-key row to the key it names. The count at an
// end says how many records of that end one record of the other end can have.
type End = [card: string, row: string, count: Count, side: Side]
const link = (id: string, from: End, to: End, more: Pick<Link, "style" | "label"> = {}): Link => ({
  id, style: "solid", ...more,
  from: { objectId: from[0], rowId: from[1], anchor: from[3] },
  to: { objectId: to[0], rowId: to[1], anchor: to[3] },
  cardinality: { from: from[2], to: to[2] },
})

// The viewer fits the cards plus a 48px margin into the frame and never
// enlarges them. `size` gives the frame that shape at quarter scale, so it
// stays inside the cards and adds no margin of its own. A narrow board gets a
// 500px-wide frame, so its cards draw at their own size in a full column.
function board(id: string, title: string, cardinalityNotation: Notation, objects: Card[], connections: Link[]) {
  const reach = (edge: (card: Card["geometry"]) => number) => Math.max(...objects.map((card) => edge(card.geometry)))
  const doc: InteractiveCanvasDocument = {
    schemaVersion: 1, id, title, mode: "diagram", family: "data-model", cardinalityNotation,
    size: {
      width: Math.max(reach((card) => card.x + card.width) + 96, 500) / 4,
      height: (reach((card) => card.y + card.height) + 96) / 4,
    },
    objects, connections,
  }
  return block("canvas", { src: `${id}.canvas.json` }, undefined, doc)
}

function allotment(notation: Notation) {
  return [
    p("Larkfield Allotments keeps one record for each plot, shed and tenant."),
    board("allotment", "Plot, Shed and Tenant Records", notation, [
      card("plot", "Plot", 0, 60, 180, [pk, fk("tenant_id", true), field("area_m2", "int")]),
      card("shed", "Shed", 300, 0, 160, [pk, fk("plot_id")]),
      card("tenant", "Tenant", 300, 148, 160, [pk, field("name", "text")]),
    ], [
      link("stands", ["shed", "plot_id", "0..1", "left"], ["plot", "id", "1", "right"]),
      link("rents", ["plot", "tenant_id", "1", "right"], ["tenant", "id", "0..1", "left"]),
    ]),
  ]
}

function apiary(notation: Notation) {
  return [
    p("Emberwick Apiary keeps one record for each frame, hive and keeper."),
    board("apiary", "Frame, Hive and Keeper Records", notation, [
      card("frame", "Frame", 0, 0, 160, [pk, fk("hive_id")]),
      card("keeper", "Keeper", 0, 148, 160, [pk, field("name", "text")]),
      card("hive", "Hive", 280, 60, 180, [pk, fk("keeper_id"), field("boxes", "int")]),
    ], [
      link("hangs", ["frame", "hive_id", "1..*", "right"], ["hive", "id", "1", "left"]),
      link("tends", ["hive", "keeper_id", "0..*", "left"], ["keeper", "id", "1", "right"]),
    ]),
  ]
}

const lineKey = [
  bullet("The database enforces each solid link."),
  bullet("Only the app checks each dashed link."),
]

function aquarium(key: boolean) {
  return [
    p("Tidewell Aquarium stores tanks, their water tests and the alerts that tests raise."),
    board("aquarium", "Alert, Test and Tank Records", "crows-foot", [
      card("test", "Test", 0, 60, 160, [pk, fk("tank_id"), field("ph", "real")]),
      card("alert", "Alert", 340, 0, 160, [pk, fk("test_id")]),
      card("tank", "Tank", 340, 148, 160, [pk, field("room", "text")]),
    ], [
      link("raises", ["alert", "test_id", "0..*", "left"], ["test", "id", "1", "right"],
        { style: "dashed", ...(key ? {} : { label: "app only" }) }),
      link("samples", ["test", "tank_id", "0..*", "right"], ["tank", "id", "1", "left"],
        key ? {} : { label: "database" }),
    ]),
    ...(key ? lineKey : []),
  ]
}

function bikes(above: boolean) {
  const chart = board("bikes", "Ride, Dock and Bike Records", "text", [
    card("ride", "Ride", 0, 0, 160, [pk, fk("bike_id"), field("minutes", "int")]),
    card("dock", "Dock", 0, 176, 160, [pk, field("street", "text")]),
    card("bike", "Bike", 280, 74, 180, [pk, fk("dock_id", true), field("model", "text")]),
  ], [
    link("uses", ["ride", "bike_id", "0..*", "right"], ["bike", "id", "1", "left"], { style: "dashed" }),
    link("parks", ["bike", "dock_id", "0..1", "left"], ["dock", "id", "0..1", "right"]),
  ])
  const intro = p("Heron Bike Share stores each ride, each bike and the dock where a bike waits.")
  return above ? [intro, ...lineKey, chart] : [intro, chart, ...lineKey]
}

function recipes(stacked: boolean): Fragment[] {
  const steps = [pk, fk("recipe_id"), field("minutes", "int")]
  const dishes = [pk, field("title", "text")]
  return [
    p("Saffron Table stores each recipe and the steps a cook follows."),
    stacked
      ? board("recipes", "Recipe and Step Records", "text", [
        card("recipe", "Recipe", 0, 0, 160, dishes),
        card("step", "Step", 0, 160, 180, steps),
      ], [link("orders", ["step", "recipe_id", "1..*", "right"], ["recipe", "id", "1", "right"])])
      : board("recipes", "Recipe and Step Records", "text", [
        card("recipe", "Recipe", 0, 14, 160, dishes),
        card("step", "Step", 280, 0, 180, steps),
      ], [link("orders", ["step", "recipe_id", "1..*", "left"], ["recipe", "id", "1", "right"])]),
  ]
}

export const modelMarks: Comparison[] = [
  {
    id: "mm-allotment-plots", title: "Larkfield Allotments plots",
    question: "Can a plot have no shed? Can a tenant have no plot?",
    A: allotment("text"), B: allotment("crows-foot"),
  },
  {
    id: "mm-apiary-hives", title: "Emberwick Apiary hives",
    question: "Can a keeper have no hives? Can a hive have no frames?",
    A: apiary("crows-foot"), B: apiary("text"),
  },
  {
    id: "mm-aquarium-alerts", title: "Tidewell Aquarium water tests",
    question: "Which link does the database enforce, and which link does only the app check?",
    A: aquarium(false), B: aquarium(true),
  },
  {
    id: "mm-bike-rides", title: "Heron Bike Share rides",
    question: "Which foreign key can be empty, and which foreign key does the database not check?",
    A: bikes(true), B: bikes(false),
  },
  {
    id: "mm-recipe-steps", title: "Saffron Table recipes",
    question: "How many recipes can one step belong to, and how few steps can one recipe have?",
    A: recipes(true), B: recipes(false),
  },
]

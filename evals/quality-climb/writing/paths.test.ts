import { expect, test } from "bun:test"
import { CANVAS_DIAGRAM_FAMILIES } from "@codecaine-ai/canvas/schema"
import { DOC_BLOCK_TYPES } from "@codecaine-ai/docs-model"
import { pathChecks } from "./paths"
import { packets, scorePage, sources } from "./run"

// A sidecar as a writer saves it. A shape takes its ID from its name.
type Arrow = "forward" | "back" | "both" | "none"
const key = (text: string) => text.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")
const shape = (text: string, type = "rectangle", x = 0, y = 0, width = 160, height = 60) =>
  ({ id: key(text), type, text, geometry: { x, y, width, height } })
const wire = (from: string, to: string, arrow?: Arrow) => ({
  id: key(`${from} to ${to} ${arrow ?? ""}`), from: { objectId: key(from) }, to: { objectId: key(to) }, ...(arrow ? { arrow } : {}),
})
type Wire = ReturnType<typeof wire>
const swap = (wires: Wire[], [from, to]: [string, string], ...next: Wire[]) => [...wires.filter(w => w.id !== wire(from, to).id), ...next]

// Score a saved board after the real Canvas validator reads it.
function scoreBoard(id: string, family: string, objects: unknown[], connections: unknown[]) {
  const { sourceHash } = packets.find(packet => packet.id === id)!
  const { title } = sources.find(source => source.id === id)!
  const doc = { schemaVersion: 1, id: "page", title, root: "root", blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["map"] },
    map: { id: "map", type: "canvas", props: { src: "./assets/canvases/map.canvas.json" }, children: [] },
  } }
  const map = { schemaVersion: 1, id: "board", mode: "diagram", family, objects, connections }
  return scorePage(id, { sourceHash, doc, boards: { map } }).results
}

function failed(id: string, family: string, objects: unknown[], connections: unknown[]) {
  const results = scoreBoard(id, family, objects, connections)
  return results.filter(result => !result.passed).map(result => result.id.slice(id.length + 1))
}

test("each missing or added change of state fails a source check with either guard layout", () => {
  // List the source transitions independently of the scorer's expected exits.
  const states = ["Idle", "Ready", "Countdown", "Hold", "Shown"]
  const move = (from: string, to: string, label: string) => ({ ...wire(from, to), label })
  const start = move("Ready", "Countdown", "Start [stage clear]")
  const moves = [
    move("Idle", "Ready", "Select cue"), move("Ready", "Idle", "Clear cue"), start,
    move("Countdown", "Hold", "Abort"), move("Hold", "Ready", "Reset"), move("Countdown", "Shown", "Timer ends"),
  ]
  for (const decision of [false, true]) {
    const objects = states.map(name => shape(name))
    if (decision) objects.push(shape("Stage clear?", "decision"))
    const allowed = (edges: typeof moves) => {
      const drawing = edges.flatMap(edge => decision && edge === start ? [
        move("Ready", "Stage clear?", "Start"), move("Stage clear?", "Countdown", "Yes"), move("Stage clear?", "Ready", "No"),
      ] : [edge])
      return scoreBoard("stage-light-cue", "state-machine", objects, drawing)
        .every(result => result.measure !== "source" || result.passed)
    }
    expect(allowed(moves)).toBe(true)
    for (const from of states) for (const to of states) {
      if (from === to) continue
      const change = move(from, to, "Other")
      const rest = moves.filter(edge => edge.id !== change.id)
      const altered = rest.length === moves.length ? [...rest, change] : rest
      expect(allowed(altered), `${from} to ${to}`).toBe(false)
    }
  }
})

test("each source names every fact its checks read and tells the writer no block or board family", () => {
  const added = sources.filter(s => Object.hasOwn(pathChecks, s.id))
  expect(added.map(source => source.id).sort()).toEqual(Object.keys(pathChecks).sort())
  const layout = new RegExp(`\\b(${[...CANVAS_DIAGRAM_FAMILIES, ...DOC_BLOCK_TYPES].join("|").replaceAll("-", "[- ]")})\\b`, "i")
  for (const { id, title, reader, source } of added) {
    expect(`${title}\n${reader}\n${source}`).not.toMatch(layout)
    for (const { kind: _kind, family: _family, expect: _fact, ...names } of Object.values(pathChecks[id])) {
      for (const name of Object.values(names).flat()) expect(source).toContain(name)
    }
  }
})

test("a role has one parent on its way to the root, whichever way the tree is drawn", () => {
  const tree = [
    ["Site Director", "Trench Lead"], ["Site Director", "Finds Lead"], ["Site Director", "Camp Manager"],
    ["Trench Lead", "Square Supervisor"], ["Trench Lead", "Planner"], ["Square Supervisor", "Digger"],
    ["Finds Lead", "Finds Clerk"], ["Finds Lead", "Conservator"], ["Finds Clerk", "Sieve Hand"], ["Camp Manager", "Cook"],
  ]
  const roles = Array.from(new Set(tree.flat()), role => shape(role))
  const dig = (wires: Wire[], extra: unknown[] = [], family = "hierarchy") => failed("dig-team", family, [...roles, ...extra], wires)
  const down = tree.map(([parent, child]) => wire(parent, child))
  // A second parent can make each link look valid in isolation. From the
  // Digger, no single reading direction follows the required chain.
  const mixed = swap(swap(down, ["Trench Lead", "Square Supervisor"], wire("Square Supervisor", "Trench Lead")),
    ["Site Director", "Trench Lead"], wire("Trench Lead", "Site Director"), wire("Site Director", "Square Supervisor"))
  const under = (child: string, ...parents: string[]) =>
    [...down.filter((_, i) => tree[i][1] !== child), ...parents.map(parent => wire(parent, child))]

  expect(dig(down)).toEqual([])
  // Arrows toward the root, plain lines and wires saved from the child end draw the same tree.
  expect(dig(tree.map(([parent, child]) => wire(child, parent)))).toEqual([])
  expect(dig(tree.map(([parent, child]) => wire(parent, child, "none")))).toEqual([])
  expect(dig(tree.map(([parent, child]) => wire(child, parent, "back")))).toEqual([])
  // A frame, a note that repeats a role name and an unnamed shape change no reporting line.
  expect(dig(down, [shape("Finds team", "section"), { ...shape("Sieve Hand", "sticky"), id: "note" }, shape("Brackmoor", "ellipse")])).toEqual([])

  for (const [wires, broken] of [
    // No parent, the role beside the sieve, a skipped role, two parents and a parent cut off from the root.
    [under("Sieve Hand"), ["sieve-parent"]],
    [under("Sieve Hand", "Trench Lead"), ["sieve-parent"]],
    [under("Sieve Hand", "Finds Lead"), ["sieve-parent"]],
    [under("Sieve Hand", "Finds Clerk", "Trench Lead"), ["sieve-parent"]],
    [under("Finds Clerk"), ["sieve-parent"]],
    // One link drawn in both directions, as two wires or as one wire with two arrowheads.
    [[...down, wire("Sieve Hand", "Finds Clerk")], ["sieve-parent"]],
    [swap(down, ["Finds Clerk", "Sieve Hand"], wire("Finds Clerk", "Sieve Hand", "both")), ["sieve-parent"]],
    // A skipped role, a second parent in the middle, a second route at the top and one reversed arrowhead.
    [under("Digger", "Trench Lead"), ["digger-chain"]],
    [under("Square Supervisor", "Trench Lead", "Finds Lead"), ["digger-chain"]],
    [[...down, wire("Camp Manager", "Trench Lead")], ["digger-chain"]],
    [mixed, ["digger-chain"]],
    [swap(down, ["Trench Lead", "Square Supervisor"], wire("Square Supervisor", "Trench Lead")), ["digger-chain"]],
  ] as const) expect(dig([...wires])).toEqual([...broken])
  expect(dig(down, [{ ...shape("Digger", "ellipse"), id: "second" }])).toEqual(["digger-chain"])
  expect(dig(down, [], "system-map")).toEqual(["sieve-parent", "digger-chain"])
})

test("a part belongs to the one owner zone it draws in, and a feed runs one way only", () => {
  const groups = ["Array Crew", "Members Desk", "Barn Trust"]
  // Zones sit in a row, or in a column when `across` is false.
  const at = (slot: number, row: number, across: boolean) => {
    const [along, other] = [slot * 400 + (row < 0 ? 0 : 40), row < 0 ? 0 : 80 + row * 120]
    return across ? [along, other] : [other, along]
  }
  const zone = (name: string, across = true) => shape(name, "section", ...at(groups.indexOf(name), -1, across), 360, 360)
  const part = (name: string, owner: string, row = 0, across = true) => shape(name, "rectangle", ...at(groups.indexOf(owner), row, across))
  const parts = (meter = "Array Crew", across = true) => [
    ...groups.map(name => zone(name, across)), part("Roof Meter", meter, 0, across), part("Tally Service", "Array Crew", 1, across),
    part("Credit Book", "Members Desk", 0, across), part("Member Portal", "Members Desk", 1, across), part("Lobby Screen", "Barn Trust", 0, across),
  ]
  const feeds = [wire("Roof Meter", "Tally Service"), wire("Tally Service", "Credit Book"), wire("Member Portal", "Credit Book"),
    wire("Credit Book", "Member Portal"), wire("Lobby Screen", "Tally Service")]
  const garden = (objects: unknown[], wires: Wire[] = feeds, family = "system-map") => failed("solar-garden", family, objects, wires)

  expect(garden(parts())).toEqual([])
  expect(garden(parts("Array Crew", false))).toEqual([])
  expect(garden(parts(), swap(feeds, ["Roof Meter", "Tally Service"], wire("Tally Service", "Roof Meter", "back")))).toEqual([])
  expect(garden(parts(), [...feeds, wire("Roof Meter", "Tally Service", "forward")])).toEqual([])
  // A frame around the whole map, and a frame in a zone with another name, own nothing.
  expect(garden([...parts(), shape("Sunfield", "section", -40, -40, 1240, 440), shape("Roof", "section", 20, 60, 200, 100)])).toEqual([])

  for (const [objects, broken] of [
    // In the zone of the group that houses it, mostly outside its own zone, and in two owner zones at once.
    [parts("Barn Trust"), ["meter-owner"]],
    [[...parts().filter(o => o.text !== "Roof Meter"), shape("Roof Meter", "rectangle", -120, 80)], ["meter-owner"]],
    [[...parts(), { ...shape("Barn Trust", "section", 20, 60, 200, 100), id: "plant-room" }], ["meter-owner"]],
    [[...parts(), { ...shape("Tally Service", "ellipse", 840, 240), id: "second" }], ["reading-feed", "total-feed"]],
  ] as const) expect(garden([...objects])).toEqual([...broken])
  for (const [wires, broken] of [
    // Reversed, no arrowhead, two arrowheads and a reply the source rules out.
    [swap(feeds, ["Roof Meter", "Tally Service"], wire("Tally Service", "Roof Meter")), ["reading-feed"]],
    [swap(feeds, ["Roof Meter", "Tally Service"], wire("Roof Meter", "Tally Service", "none")), ["reading-feed"]],
    [swap(feeds, ["Roof Meter", "Tally Service"], wire("Roof Meter", "Tally Service", "both")), ["reading-feed"]],
    [[...feeds, wire("Tally Service", "Roof Meter")], ["reading-feed"]],
    // Missing, and drawn from the part that never sends the total.
    [swap(feeds, ["Tally Service", "Credit Book"]), ["total-feed"]],
    [swap(feeds, ["Tally Service", "Credit Book"], wire("Roof Meter", "Credit Book")), ["total-feed"]],
  ] as const) expect(garden(parts(), [...wires])).toEqual([...broken])
  expect(garden(parts(), feeds, "flow")).toEqual(["meter-owner", "reading-feed", "total-feed"])
})

test("a failed test returns through Heat and both stop paths end at Scrap, with or without decisions", () => {
  const steps = ["Heat", "Quench", "File test", "Temper", "Scrap"].map(step => shape(step))
  const asks = ["Crack?", "Slides off?", "Third failure?"].map(ask => shape(ask, "decision"))
  const harden = (wires: Wire[], extra: unknown[] = [], family = "flow") => failed("chisel-hardening", family, [...steps, ...extra], wires)
  // The exits as wires between the steps, then the same exits through three decisions.
  const direct = [wire("Heat", "Quench"), wire("Quench", "File test"), wire("Quench", "Scrap"),
    wire("File test", "Temper"), wire("File test", "Heat"), wire("File test", "Scrap")]
  const asked = [wire("Heat", "Quench"), wire("Quench", "Crack?"), wire("Crack?", "Scrap"), wire("Crack?", "File test"),
    wire("File test", "Slides off?"), wire("Slides off?", "Temper"), wire("Slides off?", "Third failure?"),
    wire("Third failure?", "Heat"), wire("Third failure?", "Scrap")]

  expect(harden(direct)).toEqual([])
  expect(harden(asked, asks)).toEqual([])
  expect(harden(asked.map(w => ({ ...w, from: w.to, to: w.from, arrow: "back" })), asks)).toEqual([])
  // Both outcomes can run on to one shared end shape.
  expect(harden([...asked, wire("Temper", "End"), wire("Scrap", "End")], [...asks, shape("End", "ellipse")])).toEqual([])

  for (const [wires, broken] of [
    // The retry returns to the wrong step, has a second way back, has no arrowhead or points the wrong way.
    [swap(direct, ["File test", "Heat"], wire("File test", "Quench")), ["retry"]],
    [[...direct, wire("File test", "Quench")], ["retry"]],
    [swap(direct, ["File test", "Heat"], wire("File test", "Heat", "none")), ["retry"]],
    [swap(direct, ["File test", "Heat"], wire("Heat", "File test")), ["retry"]],
    // The chisel goes back to Heat, but Heat leads on with no Quench.
    [swap(direct, ["Heat", "Quench"], wire("Heat", "File test")), ["retry"]],
    // The loop has no exit, or the exit comes after the next Heat.
    [swap(direct, ["File test", "Scrap"]), ["retry-exit"]],
    [swap(direct, ["File test", "Scrap"], wire("Heat", "Scrap")), ["retry-exit"]],
    [swap(direct, ["Quench", "Scrap"]), ["crack-stop"]],
    // Scrap leads back into the work, by an arrow or by a line with no arrowhead.
    [[...direct, wire("Scrap", "Heat")], ["retry-exit", "crack-stop"]],
    [swap(direct, ["File test", "Scrap"], wire("File test", "Scrap", "none")), ["retry-exit", "crack-stop"]],
  ] as const) expect(harden([...wires])).toEqual([...broken])
  for (const [wires, broken] of [
    [swap(asked, ["Third failure?", "Heat"], wire("Third failure?", "Quench")), ["retry"]],
    [swap(asked, ["Third failure?", "Scrap"]), ["retry-exit"]],
    // The crack decision comes after the File test, so the smith files a cracked chisel.
    [swap(swap(asked, ["Quench", "Crack?"], wire("Quench", "File test")), ["Crack?", "File test"], wire("File test", "Crack?"),
      wire("Crack?", "Slides off?")).filter(w => w.id !== wire("File test", "Slides off?").id), ["crack-stop"]],
  ] as const) expect(harden([...wires], asks)).toEqual([...broken])
  expect(harden(direct, [{ ...shape("Heat", "ellipse"), id: "second" }])).toEqual(["retry"])
  expect(harden(direct, [], "state-machine")).toEqual(["retry", "retry-exit", "crack-stop"])
})

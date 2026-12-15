import { SECTION_CAPTURE_OVERLAP_THRESHOLD } from "@codecaine-ai/canvas/geometry"
import { connectionArrow, type InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { routeWires } from "./boards"

// Each rule reads one Canvas sidecar. Names are exact source literals. A rule
// never reads a wire label, a line style, a color or an ID that the writer
// chose. It asks for no fixed place on the page and no fixed kind of shape.
export type PathRule = { kind: "path" } & (
  // Each name has the next name as its only parent. `root` is the top of the tree.
  | { family: "hierarchy"; expect: "chain"; nodes: [string, string, ...string[]]; root: string }
  // `owners` lists every owner in the source, so a part in two zones fails.
  | { family: "system-map"; expect: "owner"; part: string; owner: string; owners: string[] }
  | { family: "system-map"; expect: "one-way"; from: string; to: string }
  // `steps` lists every named step in the source. Any other shape, such as a
  // decision, is a point on the way from one step to the next.
  | { family: "flow"; expect: "only-via"; from: string; via: string; to: string; steps: string[] }
  | { family: "flow"; expect: "stop"; from: string; stop: string; steps: string[] }
)

const chain = (root: string, ...nodes: [string, string, ...string[]]): PathRule =>
  ({ kind: "path", family: "hierarchy", expect: "chain", nodes, root })
const groups = ["Array Crew", "Members Desk", "Barn Trust"]
const sends = (from: string, to: string): PathRule => ({ kind: "path", family: "system-map", expect: "one-way", from, to })
const forge = ["Heat", "Quench", "File test", "Temper", "Scrap"]
const scrap = (from: string): PathRule => ({ kind: "path", family: "flow", expect: "stop", from, stop: "Scrap", steps: forge })

// One check per drawing error, so a failed run shows which error occurred.
export const pathChecks: Record<string, Record<string, PathRule>> = {
  "dig-team": {
    "sieve-parent": chain("Site Director", "Sieve Hand", "Finds Clerk"),
    "digger-chain": chain("Site Director", "Digger", "Square Supervisor", "Trench Lead", "Site Director"),
  },
  "solar-garden": {
    "meter-owner": { kind: "path", family: "system-map", expect: "owner", part: "Roof Meter", owner: "Array Crew", owners: groups },
    "reading-feed": sends("Roof Meter", "Tally Service"),
    "total-feed": sends("Tally Service", "Credit Book"),
  },
  "chisel-hardening": {
    retry: { kind: "path", family: "flow", expect: "only-via", from: "File test", via: "Heat", to: "Quench", steps: forge },
    "retry-exit": scrap("File test"),
    "crack-stop": scrap("Quench"),
  },
}

type Board = InteractiveCanvasDocument

// A name identifies a shape only when exactly one shape carries it. A frame
// groups shapes and a note comments on them, so neither one is a shape here.
function named(board: Board, name: string) {
  const found = board.objects.filter(object => object.text.trim() === name && object.type !== "section" && object.type !== "sticky")
  return found.length === 1 ? found[0] : undefined
}

// One way to travel along a wire. `ahead` means an arrowhead points the way
// of travel. `behind` means an arrowhead points back at the start.
type Move = { wire: string; from: string; to: string; ahead: boolean; behind: boolean }

function moves(board: Board): Move[] {
  return routeWires(board).flatMap(wire => {
    const arrow = connectionArrow(wire)
    const [a, b] = [wire.from.objectId, wire.to.objectId]
    const [atB, atA] = [arrow === "forward" || arrow === "both", arrow === "back" || arrow === "both"]
    return [{ wire: wire.id, from: a, to: b, ahead: atB, behind: atA }, { wire: wire.id, from: b, to: a, ahead: atA, behind: atB }]
  })
}

// A reader follows a wire along its one arrowhead, or either way when it has
// none or two. Only a wire with one arrowhead proves a direction.
const open = (move: Move) => move.ahead || !move.behind
const proven = (move: Move) => move.ahead && !move.behind

// Every shape that a route from `start` arrives at. A route can end at a
// closed shape, but it never continues through one.
function reach(ways: Move[], start: string, closed: ReadonlySet<string> = new Set()) {
  const seen = new Set<string>()
  const queue = [start]
  for (const at of queue) {
    for (const move of ways) {
      if (move.from !== at || seen.has(move.to)) continue
      seen.add(move.to)
      if (!closed.has(move.to)) queue.push(move.to)
    }
  }
  return seen
}

// The one wire from a shape up to its parent. `toward` keeps the moves that
// can lead to the root. The root must be above the shape, and every route
// from the shape to the root must use that wire.
function rung(all: Move[], toward: (move: Move) => boolean, lower: string, upper: string, root: string) {
  const [wire, ...more] = all.filter(move => move.from === lower && move.to === upper)
  if (!wire || more.length) return false
  const lines = all.filter(toward)
  return reach(lines, lower).has(root) && !reach(lines.filter(move => move.wire !== wire.wire), lower).has(root)
}

// A flow as its named steps see it. One step leads to the next when one-way
// wires join them through unnamed shapes only.
function flow(board: Board, steps: string[]) {
  const ways = moves(board)
  const stepIds = new Set(board.objects.filter(object => steps.includes(object.text.trim())).map(object => object.id))
  return {
    stepIds, routes: ways.filter(open),
    leads: (from: string, to: string) => reach(ways.filter(proven), from, stepIds).has(to),
  }
}

export function matchesPath(rule: PathRule, board: Board): boolean {
  if (board.family !== rule.family) return false
  switch (rule.expect) {
    case "chain": {
      const all = moves(board)
      const [root, ...ids] = [rule.root, ...rule.nodes].map(name => named(board, name)?.id)
      // A tree has every arrowhead away from the root, every one toward it, or none. Travel
      // to the root then runs against the arrowheads or along them, never both.
      return [(move: Move) => !move.ahead, (move: Move) => !move.behind].some(toward => ids.slice(1).every((upper, i) => {
        const lower = ids[i]
        return !!root && !!lower && !!upper && rung(all, toward, lower, upper, root)
      }))
    }
    case "owner": {
      const part = named(board, rule.part)
      if (!part) return false
      // Canvas files a shape under a frame that covers this share of its box.
      const zones = board.objects.filter(frame => {
        if (frame.type !== "section" || !rule.owners.includes(frame.text.trim())) return false
        const [a, b] = [frame.geometry, part.geometry]
        const wide = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
        const tall = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
        return wide > 0 && tall > 0 && wide * tall >= SECTION_CAPTURE_OVERLAP_THRESHOLD * b.width * b.height
      })
      return zones.length === 1 && zones[0].text.trim() === rule.owner
    }
    case "one-way": {
      const [from, to] = [rule.from, rule.to].map(name => named(board, name)?.id)
      const between = from && to ? moves(board).filter(move => move.from === from && move.to === to) : []
      return between.length > 0 && between.every(proven)
    }
    case "only-via": {
      const [from, via, to] = [rule.from, rule.via, rule.to].map(name => named(board, name)?.id)
      if (!from || !via || !to) return false
      const { leads, routes } = flow(board, rule.steps)
      return leads(from, via) && leads(via, to) && !reach(routes, from, new Set([via])).has(to)
    }
    case "stop": {
      const [from, stop] = [rule.from, rule.stop].map(name => named(board, name)?.id)
      if (!from || !stop) return false
      const { leads, routes, stepIds } = flow(board, rule.steps)
      // A shared end shape can follow the stop. A named step cannot.
      return leads(from, stop) && !Array.from(reach(routes, stop)).some(id => stepIds.has(id))
    }
    default: {
      const _exhaustive: never = rule
      return _exhaustive
    }
  }
}

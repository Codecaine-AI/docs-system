import {
  connectionArrow, type CanvasCardinality, type InteractiveCanvasConnection, type InteractiveCanvasDocument,
  type InteractiveCanvasObject,
} from "@codecaine-ai/canvas/schema"

// One end of a relation: the record, the field row the wire attaches to and
// the count mark drawn at that end. All three are literals from the source.
type RowEnd = { record: string; field: string; count: CanvasCardinality }

// Each rule reads one Canvas sidecar. Names are exact source literals. Writer
// chosen object, row and connection IDs never appear in a rule.
export type BoardRule = { kind: "board" } & (
  | { family: "data-model"; expect: "relation"; ends: [RowEnd, RowEnd] }
  | { family: "data-model"; expect: "join"; via: string; outer: [string, string] }
  | { family: "state-machine"; expect: "guard"; from: string; to: string; guard: string }
  | { family: "state-machine"; expect: "route"; states: string[] }
  | { family: "state-machine"; expect: "terminal"; state: string; from: string }
  | { family: "state-machine"; expect: "forbidden-path"; from: string; to: string; via: string }
)

type Board = InteractiveCanvasDocument
type Wire = InteractiveCanvasConnection

// A name identifies an object only when exactly one card or shape carries it.
// A record is an entity card. A state is any shape except a frame or a note.
function named(board: Board, name: string) {
  const record = board.family === "data-model"
  const found = board.objects.filter(object => object.text.trim() === name
    && (record ? object.type === "entity" : !["entity", "section", "sticky"].includes(object.type)))
  return found.length === 1 ? found[0] : undefined
}

const between = (board: Board, a: InteractiveCanvasObject, b: InteractiveCanvasObject) => board.connections.filter(wire =>
  (wire.from.objectId === a.id && wire.to.objectId === b.id) || (wire.from.objectId === b.id && wire.to.objectId === a.id))

// A collapsed card draws no rows, so its wires leave from the card edge.
function attaches(object: InteractiveCanvasObject, end: Wire["from"], mark: CanvasCardinality | undefined, want: RowEnd) {
  if (end.objectId !== object.id || object.collapsed || mark !== want.count) return false
  return object.rows?.find(row => row.id === end.rowId)?.name === want.field
}

function relation(board: Board, [x, y]: [RowEnd, RowEnd]) {
  const a = named(board, x.record)
  const b = named(board, y.record)
  if (!a || !b) return false
  const wires = between(board, a, b)
  if (wires.length !== 1) return false
  const { from, to, cardinality } = wires[0]
  // Either end can start the wire. Each count stays with its own record and row.
  return (attaches(a, from, cardinality?.from, x) && attaches(b, to, cardinality?.to, y))
    || (attaches(b, from, cardinality?.from, y) && attaches(a, to, cardinality?.to, x))
}

type Step = { from: string; to: string; wire: Wire; oneWay: boolean }

// A wire with no arrowhead, or with two, can be read in both directions. It
// never proves a required transition and always counts as a route.
function steps(board: Board): Step[] {
  return board.connections.flatMap(wire => {
    const arrow = connectionArrow(wire)
    const oneWay = arrow === "forward" || arrow === "back"
    const forward = { from: wire.from.objectId, to: wire.to.objectId, wire, oneWay }
    const back = { from: forward.to, to: forward.from, wire, oneWay }
    return arrow === "forward" ? [forward] : arrow === "back" ? [back] : [forward, back]
  })
}

function transition(board: Board, from: string, to: string) {
  const [a, b] = [named(board, from), named(board, to)]
  const found = a && b ? steps(board).filter(step => step.from === a.id && step.to === b.id) : []
  return found.length === 1 && found[0].oneWay ? found[0].wire : undefined
}

const guards = (label = "") => Array.from(label.matchAll(/\[([^[\]]*)\]/g), match => match[1].trim())

function reaches(board: Board, start: string, goal: string, without: string) {
  const all = steps(board)
  const seen = new Set([start])
  const queue = [start]
  for (const state of queue) {
    for (const step of all) {
      if (step.from !== state || step.to === without || seen.has(step.to)) continue
      if (step.to === goal) return true
      seen.add(step.to)
      queue.push(step.to)
    }
  }
  return false
}

export function matchesBoard(rule: BoardRule, board: Board): boolean {
  if (board.family !== rule.family) return false
  switch (rule.expect) {
    case "relation":
      return relation(board, rule.ends)
    case "join": {
      const via = named(board, rule.via)
      const [a, b] = rule.outer.map(name => named(board, name))
      return !!via && !!a && !!b && between(board, a, via).length > 0 && between(board, b, via).length > 0
        && between(board, a, b).length === 0
    }
    case "guard": {
      const wire = transition(board, rule.from, rule.to)
      const own = guards(wire?.label)
      return !!wire && own.length === 1 && own[0] === rule.guard
        && board.connections.every(other => other === wire || !guards(other.label).includes(rule.guard))
    }
    case "route":
      return rule.states.slice(1).every((state, i) => transition(board, rule.states[i], state))
    case "terminal": {
      const state = named(board, rule.state)
      return !!state && !!transition(board, rule.from, rule.state) && !steps(board).some(step => step.from === state.id)
    }
    case "forbidden-path": {
      // The permitted route must be on the board, so an empty board cannot pass.
      const [from, to, via] = [rule.from, rule.to, rule.via].map(name => named(board, name))
      return !!from && !!to && !!via && !!transition(board, rule.from, rule.via) && !!transition(board, rule.via, rule.to)
        && !reaches(board, from.id, to.id, via.id)
    }
    default: {
      const _exhaustive: never = rule
      return _exhaustive
    }
  }
}

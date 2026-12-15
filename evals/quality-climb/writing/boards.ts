import {
  connectionArrow, type CanvasCardinality, type InteractiveCanvasConnection, type InteractiveCanvasDocument,
  type InteractiveCanvasObject,
} from "@codecaine-ai/canvas/schema"

// One end of a relation: the record, the field row the wire attaches to and
// the count mark drawn at that end. All three are literals from the source.
type RowEnd = { record: string; field: string; count: CanvasCardinality }

// `machine` lists every state in the source. A rule finds a state by its
// exact name and reads every other shape by its kind: see `chart`.
type Machine = { family: "state-machine"; machine: readonly string[] }
type Move = { from: string; to: string; trigger: string }
// `to` lists every state that one step from `from` can reach. An empty list means none.
type Exit = { from: string; to: string[] }

// Each rule reads one Canvas sidecar. Names are exact source literals. Writer
// chosen object, row and connection IDs never appear in a rule.
export type BoardRule = { kind: "board" } & (
  | { family: "data-model"; expect: "relation"; ends: [RowEnd, RowEnd] }
  | { family: "data-model"; expect: "join"; via: string; outer: [string, string] }
  // The transition needs the condition, on a direct wire or through a decision.
  // `opposite` is the source's name for the condition when it is false, if it has one.
  | Machine & { expect: "guard"; from: string; to: string; guard: string; opposite?: string }
  // A drawing convention, never a fact: the condition sits in brackets on one direct wire.
  | Machine & { expect: "direct-guard"; from: string; to: string; guard: string }
  | Machine & { expect: "triggers"; transitions: [Move, ...Move[]] }
  | Machine & { expect: "route"; states: [string, string, ...string[]] }
  | Machine & { expect: "exits"; exits: [Exit, ...Exit[]] }
  | Machine & { expect: "terminal"; state: string; from: string }
  | Machine & { expect: "forbidden-path"; from: string; to: string; via: string }
)

type Board = InteractiveCanvasDocument
type Shape = InteractiveCanvasObject
type Wire = InteractiveCanvasConnection

// A frame groups shapes, a note comments on them and an entity card holds a
// record. None of them is a state or a decision.
const aside = (object: Shape) => object.type === "entity" || object.type === "section" || object.type === "sticky"

// A name identifies an object only when exactly one card or shape carries it.
function named(board: Board, name: string) {
  const record = board.family === "data-model"
  const found = board.objects.filter(object => object.text.trim() === name && (record ? object.type === "entity" : !aside(object)))
  return found.length === 1 ? found[0] : undefined
}

const between = (board: Board, a: Shape, b: Shape) => board.connections.filter(wire =>
  (wire.from.objectId === a.id && wire.to.objectId === b.id) || (wire.from.objectId === b.id && wire.to.objectId === a.id))

// A collapsed card draws no rows, so its wires leave from the card edge.
function attaches(object: Shape, end: Wire["from"], mark: CanvasCardinality | undefined, want: RowEnd) {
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

// A note can explain several parts of the same diagram. Its connectors
// never carry a transition, a dependency or a reporting relationship.
export function routeWires(board: Board) {
  const notes = new Set(board.objects.filter(object => object.type === "sticky").map(object => object.id))
  return board.connections.filter(wire => !notes.has(wire.from.objectId) && !notes.has(wire.to.objectId))
}

// A wire with no arrowhead, or with two, can be read in both directions. It
// never proves a required transition and always counts as a route.
function steps(board: Board): Step[] {
  return routeWires(board).flatMap(wire => {
    const arrow = connectionArrow(wire)
    const oneWay = arrow === "forward" || arrow === "back"
    const forward = { from: wire.from.objectId, to: wire.to.objectId, wire, oneWay }
    const back = { from: forward.to, to: forward.from, wire, oneWay }
    return arrow === "forward" ? [forward] : arrow === "back" ? [back] : [forward, back]
  })
}

// How a board draws one machine, as three kinds of shape.
function chart(board: Board, machine: readonly string[]) {
  const shapes = board.objects.filter(object => !aside(object))
  const pick = (test: (object: Shape) => boolean) => new Set(shapes.filter(test).map(object => object.id))
  const states = pick(object => machine.includes(object.text.trim()))
  // The machine never rests at a point. A point is a decision, typed or drawn
  // as a diamond, or a shape with no name, such as a start mark.
  const points = pick(object => !states.has(object.id)
    && (object.text.trim() === "" || object.type === "decision" || object.style?.shape === "diamond"))
  // Any other shape with a name reads as a state that the source does not have.
  const strays = pick(object => !states.has(object.id) && !points.has(object.id))
  return { all: steps(board), states, points, strays }
}

// The shortest way from one state to another, as its steps. It can pass
// through points only. `without` leaves one wire out.
function way(all: Step[], points: ReadonlySet<string>, from: string, to: string, without?: Wire) {
  const seen = new Set<string>()
  const queue: Step[][] = [[]]
  for (const path of queue) {
    const at = path.at(-1)?.to ?? from
    for (const step of all) {
      if (step.from !== at || step.wire === without || seen.has(step.to)) continue
      if (step.to === to) return [...path, step]
      seen.add(step.to)
      if (points.has(step.to)) queue.push([...path, step])
    }
  }
  return undefined
}

// A required transition needs exactly one way from the first state to the
// second, with one arrowhead on each wire. A second way exists when the
// states still join without one of the wires.
function transition(board: Board, machine: readonly string[], from: string, to: string) {
  const [a, b] = [named(board, from), named(board, to)]
  if (!a || !b) return undefined
  const { all, points } = chart(board, machine)
  const path = way(all, points, a.id, b.id)
  return path?.every(step => step.oneWay) && !path.some(step => way(all, points, a.id, b.id, step.wire)) ? path : undefined
}

// Letter case, spacing and a closing question mark or full stop never change a label.
const plain = (text: string) => text.toLowerCase().replace(/\s+/g, " ").trim().replace(/[?.!:]+$/, "").trim()
const bracketed = /\[([^[\]]*)\]/g

// A label states each condition in square brackets. The rest names the action.
function read(label = "") {
  return {
    said: plain(label.replace(bracketed, " ")),
    guards: Array.from(label.matchAll(bracketed), match => plain(match[1])).filter(Boolean),
  }
}

// An action counts as whole words in order, so "Restart" never names "Start".
function mentions(label: string, action: string) {
  const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)
  const [said, name] = [words(label), words(action)]
  return name.length > 0 && said.some((_, i) => name.every((word, j) => said[i + j] === word))
}

// A condition that a step needs to be true, or to be false.
type Claim = { text: string; holds: boolean }
const yes = ["yes", "y", "true"]
const no = ["no", "n", "false"]

// A wire that leaves a state needs each condition in its brackets. A wire
// that leaves a point answers the question in the point. A yes label, or no
// label at all, needs the question to be true. A no label needs it to be
// false. Any other label states its own condition.
function claims(board: Board, states: ReadonlySet<string>, step: Step): Claim[] {
  const { said, guards } = read(step.wire.label)
  if (states.has(step.from)) return guards.map(text => ({ text, holds: true }))
  const question = plain(board.objects.find(object => object.id === step.from)?.text.replace(/[[\]]/g, " ") ?? "")
  const answers = [said, ...guards].filter(Boolean)
  if (!answers.length) return [{ text: question, holds: true }]
  return answers.map(text => no.includes(text) ? { text: question, holds: false }
    : { text: yes.includes(text) ? question : text, holds: true })
}

function guarded(board: Board, rule: Extract<BoardRule, { expect: "guard" }>) {
  const path = transition(board, rule.machine, rule.from, rule.to)
  if (!path) return false
  const { all, states } = chart(board, rule.machine)
  const [guard, opposite] = [plain(rule.guard), rule.opposite === undefined ? undefined : plain(rule.opposite)]
  const meets = (claim: Claim) => claim.text !== "" && claim.text === (claim.holds ? guard : opposite)
  const own = path.flatMap(step => claims(board, states, step))
  // The transition needs the condition and nothing else. No other wire needs
  // the condition. No second wire enters a point on the way, because that
  // wire would share the condition.
  return own.length > 0 && own.every(meets)
    && !all.some(step => !path.some(used => used.wire === step.wire) && claims(board, states, step).some(meets))
    && path.slice(1).every(exit => all.filter(step => step.to === exit.from).length === 1)
}

// What one step from a state can reach: each state, and each stray, that a
// reader arrives at before any other. The step passes through points and
// frames. Every wire counts in each direction that a reader can follow.
function after(board: Board, machine: readonly string[], from: Shape) {
  const { all, states, strays } = chart(board, machine)
  const seen = new Set([from.id])
  const queue = [from.id]
  const found: string[] = []
  for (const at of queue) {
    for (const step of all) {
      if (step.from !== at || seen.has(step.to)) continue
      seen.add(step.to)
      if (states.has(step.to) || strays.has(step.to)) found.push(step.to)
      else queue.push(step.to)
    }
  }
  return found
}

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
    case "guard":
      return guarded(board, rule)
    case "direct-guard": {
      const path = transition(board, rule.machine, rule.from, rule.to)
      return path?.length === 1 && read(path[0].wire.label).guards.includes(plain(rule.guard))
    }
    case "triggers":
      // The action sits on the wire that leaves the state. That wire names no
      // other action of the rule, unless the other name is part of its own.
      return rule.transitions.every(own => {
        const { said } = read(transition(board, rule.machine, own.from, own.to)?.[0].wire.label)
        return mentions(said, own.trigger)
          && !rule.transitions.some(other => !mentions(own.trigger, other.trigger) && mentions(said, other.trigger))
      })
    case "route":
      return rule.states.slice(1).every((state, i) => transition(board, rule.machine, rule.states[i], state))
    case "exits":
      return rule.exits.every(exit => {
        const from = named(board, exit.from)
        const want = exit.to.map(name => named(board, name)?.id)
        const found = from ? after(board, rule.machine, from) : undefined
        return !!found && found.every(id => want.includes(id)) && want.every(id => id !== undefined && found.includes(id))
      })
    case "terminal": {
      const state = named(board, rule.state)
      return !!state && !!transition(board, rule.machine, rule.from, rule.state) && after(board, rule.machine, state).length === 0
    }
    case "forbidden-path": {
      // The permitted route must be on the board, so an empty board cannot pass.
      const [from, to, via] = [rule.from, rule.to, rule.via].map(name => named(board, name))
      return !!from && !!to && !!via && !!transition(board, rule.machine, rule.from, rule.via)
        && !!transition(board, rule.machine, rule.via, rule.to) && !reaches(board, from.id, to.id, via.id)
    }
    default: {
      const _exhaustive: never = rule
      return _exhaustive
    }
  }
}

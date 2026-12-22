import { describe, expect, test } from "bun:test"
import { applyAgentPatchOperations, type CanvasAgentPatchOperation } from "@codecaine-ai/canvas/actions"
import {
  connectionArrow, validateInteractiveCanvasDocument, type CanvasArrowDirection, type InteractiveCanvasDocument,
  type InteractiveCanvasObject,
} from "@codecaine-ai/canvas/schema"
import type { DocDocument } from "@codecaine-ai/docs-model"
import { stateChanges } from "../review/cases/state-changes"
import { matchesBoard, type BoardRule } from "./boards"
import { checks } from "./checks"
import { packets, scorePage, sources } from "./run"

type Board = InteractiveCanvasDocument
type Edit = CanvasAgentPatchOperation
const machine = (...states: string[]) => ({ kind: "board", family: "state-machine", machine: states }) as const

// The Docs server saves a writer's canvas edit through this validator and this patch fold.
function valid(raw: unknown): Board {
  const checked = validateInteractiveCanvasDocument(raw)
  if (!checked.ok) throw new Error(JSON.stringify(checked.issues))
  return checked.document
}

// The Docs server refuses a patch with a skipped edit, so a drawing here does too.
function draw(board: Board, ...edits: Edit[]): Board {
  const patched = applyAgentPatchOperations(board, edits)
  if (patched.skipped.length) throw new Error(patched.skipped.map(skip => skip.reason).join(" "))
  return patched.document
}

type Look = { type?: InteractiveCanvasObject["type"]; style?: InteractiveCanvasObject["style"] }
const shape = (id: string, text: string, place: number, look: Look = {}): Edit => ({
  type: "addObject",
  object: { id, type: "process", text, geometry: { x: 240 * (place % 4), y: 200 * Math.floor(place / 4), width: 160, height: 80 }, ...look },
})
const wire = (from: string, to: string, label?: string, arrow?: CanvasArrowDirection): Edit =>
  ({ type: "addConnection", connection: { id: from + "-" + to, from: { objectId: from }, to: { objectId: to }, label, arrow } })
const relabel = (connectionId: string, label: string | null): Edit => ({ type: "updateConnection", connectionId, patch: { label } })
const aim = (connectionId: string, arrow: CanvasArrowDirection): Edit => ({ type: "updateConnection", connectionId, patch: { arrow } })
const cut = (connectionId: string): Edit => ({ type: "removeConnection", connectionId })

const id = "stage-light-cue"
const [cue] = sources.filter(source => source.id === id)
const [packet] = packets.filter(item => item.id === id)

function score(board: Board) {
  const doc: DocDocument = {
    id: "doc-test", schemaVersion: 1, title: cue.title, root: "root",
    blocks: {
      root: { id: "root", type: "paragraph", props: {}, text: [{ insert: "" }], children: ["diagram"] },
      diagram: { id: "diagram", type: "canvas", props: { src: "./assets/canvases/panel.canvas.json" }, text: [{ insert: "" }], children: [] },
    },
  }
  return scorePage(id, { sourceHash: packet.sourceHash, doc, boards: { diagram: board } }).results
}
const failed = (board: Board) => score(board).filter(result => !result.passed).map(result => result.id.slice(id.length + 1))

// The panel as the source states it, with the condition in brackets on a direct wire.
const panel = draw(
  valid({ schemaVersion: 1, id: "panel", mode: "diagram", family: "state-machine", objects: [], connections: [] }),
  ...["Idle", "Ready", "Countdown", "Hold", "Shown"].map((name, place) => shape(name.toLowerCase(), name, place)),
  wire("idle", "ready", "Select cue"), wire("ready", "idle", "Clear cue"), wire("ready", "countdown", "Start [stage clear]"),
  wire("countdown", "shown", "Timer ends"), wire("countdown", "hold", "Abort"), wire("hold", "ready", "Reset"),
)

// The same panel with the condition in a decision. `ask` draws the decision and the wire into it.
const diamond: Look = { type: "decision", style: { shape: "diamond" } }
const ask = (question = "Stage clear?", look = diamond) =>
  [cut("ready-countdown"), shape("check", question, 5, look), wire("ready", "check", "Start")]
const decided = draw(panel, ...ask(), wire("check", "countdown", "Yes"), wire("check", "ready", "No"))

type Row = [name: string, board: Board, broken: string[]]
const every = ["guard", "triggers", "recovery", "hold-exits", "exits", "terminal", "no-shortcut", "guard-notation"]

// The five boards of the scorer audit.
const audited: Row[] = [
  ["the condition in brackets on a direct wire", panel, []],
  ["the same condition through a decision", decided, ["guard-notation"]],
  ["Abort in place of Start", draw(panel, relabel("ready-countdown", "Abort [stage clear]")), ["triggers"]],
  ["an exit from Hold to Idle", draw(panel, wire("hold", "idle", "Skip reset")), ["hold-exits"]],
  ["a wire from Hold to Countdown", draw(panel, wire("hold", "countdown", "Skip reset")), ["hold-exits", "no-shortcut"]],
]

const varied: Row[] = [
  ["letter case and spacing", draw(panel, relabel("ready-countdown", "start  [ Stage  Clear ]"), relabel("hold-ready", "RESET")), []],
  ["words around the action", draw(panel, relabel("ready-countdown", "Operator presses Start [stage clear]"),
    relabel("countdown-hold", "Abort pressed"), relabel("hold-ready", "Reset.")), []],
  ["the condition before the action", draw(panel, relabel("ready-countdown", "[stage clear?] Start")), []],
  ["a wire drawn from its target with the arrowhead at its start", draw(panel, cut("hold-ready"), wire("ready", "hold", "Reset", "back")), []],
  ["one wire with two arrowheads for the two moves between Idle and Ready",
    draw(panel, cut("idle-ready"), cut("ready-idle"), wire("idle", "ready", "Select or clear cue", "both")), []],
  ["a start mark that carries a name", draw(panel, shape("begin", "Start", 6, { type: "ellipse" }), wire("begin", "idle")), []],
  ["an end mark with no name after the final state", draw(panel, shape("end", "", 6, { type: "ellipse" }), wire("shown", "end")), []],
  ["a loop for a refused Start", draw(panel, wire("ready", "ready", "Start [stage not clear]")), []],
  ["a note that repeats a state name, joined to that state by a plain line",
    draw(panel, shape("note", "Hold", 6, { type: "sticky" }), wire("note", "hold", undefined, "none")), []],
  ["a frame around two states", draw(panel, shape("frame", "Recovery", 6, { type: "section" })), []],
  ["lower case yes and no", draw(panel, ...ask(), wire("check", "countdown", "yes"), wire("check", "ready", "no")), ["guard-notation"]],
  ["bracketed true and false", draw(panel, ...ask(), wire("check", "countdown", "[True]"), wire("check", "ready", "[False]")), ["guard-notation"]],
  ["the condition itself on the exit", draw(panel, ...ask("Stage?"), wire("check", "countdown", "Stage clear"),
    wire("check", "ready", "Stage blocked")), ["guard-notation"]],
  ["one exit with no label and a No exit", draw(panel, ...ask(), wire("check", "countdown"), wire("check", "ready", "No")), ["guard-notation"]],
  ["a decision with one exit", draw(panel, ...ask("STAGE CLEAR"), wire("check", "countdown", "Yes")), ["guard-notation"]],
  ["a decision by type that Canvas draws as a box", draw(panel, ...ask("Stage clear?", { type: "decision" }),
    wire("check", "countdown", "Yes"), wire("check", "ready", "No")), ["guard-notation"]],
  ["a diamond of another type", draw(panel, ...ask("[stage clear]", { style: { shape: "diamond" } }),
    wire("check", "countdown", "Yes"), wire("check", "ready", "No")), ["guard-notation"]],
  ["the condition on the wire and in the decision", draw(panel, ...ask(), relabel("ready-check", "Start [stage clear]"),
    wire("check", "countdown", "Yes")), ["guard-notation"]],
  ["a note joined to the decision by a plain line", draw(decided, shape("note", "Ask the stage manager", 6, { type: "sticky" }),
    wire("note", "check", undefined, "none")), ["guard-notation"]],
]

const wrong: Row[] = [
  ["Reset and Abort on each other's wire", draw(panel, relabel("countdown-hold", "Reset"), relabel("hold-ready", "Abort")), ["triggers"]],
  ["two actions on one wire", draw(panel, relabel("ready-countdown", "Start or Abort [stage clear]")), ["triggers"]],
  ["a longer word that contains the action", draw(panel, relabel("ready-countdown", "Restart [stage clear]")), ["triggers"]],
  ["a wire with no label", draw(panel, relabel("hold-ready", null)), ["triggers"]],
  ["no condition", draw(panel, relabel("ready-countdown", "Start")), ["guard", "guard-notation"]],
  ["other wording for the condition", draw(panel, relabel("ready-countdown", "Start [stage is clear]")), ["guard", "guard-notation"]],
  ["the condition outside brackets", draw(panel, relabel("ready-countdown", "Start if stage clear")), ["guard", "guard-notation"]],
  ["a second condition on the wire", draw(panel, relabel("ready-countdown", "Start [stage clear] [cue loaded]")), ["guard"]],
  ["the condition on a second wire", draw(panel, relabel("hold-ready", "Reset [stage clear]")), ["guard"]],
  ["the condition on the wrong wire only", draw(panel, relabel("ready-countdown", "Start"), relabel("hold-ready", "Reset [stage clear]")),
    ["guard", "guard-notation"]],
  ["a decision about another condition", draw(panel, ...ask("Cue loaded?"), wire("check", "countdown", "Yes"), wire("check", "ready", "No")),
    ["guard", "guard-notation"]],
  ["Yes and No on each other's exit", draw(panel, ...ask(), wire("check", "countdown", "No"), wire("check", "ready", "Yes")),
    ["guard", "guard-notation"]],
  ["the start wire reversed", draw(panel, cut("ready-countdown"), wire("countdown", "ready", "Start [stage clear]")),
    ["guard", "triggers", "exits", "no-shortcut", "guard-notation"]],
  ["an exit from Shown", draw(panel, wire("shown", "idle", "Repeat")), ["terminal"]],
  ["Shown after Hold and never after Countdown", draw(panel, cut("countdown-shown"), wire("hold", "shown", "Timer ends")),
    ["hold-exits", "exits", "terminal"]],
  ["an exit from Idle to Countdown", draw(panel, wire("idle", "countdown", "Start")), ["exits"]],
  ["no moves between Idle and Ready", draw(panel, cut("idle-ready"), cut("ready-idle")), ["exits"]],
  ["a route from Hold to Countdown through Idle", draw(panel, wire("hold", "idle", "Clear cue"), wire("idle", "countdown", "Start")),
    ["hold-exits", "exits", "no-shortcut"]],
  ["a sixth state after Hold", draw(panel, shape("paused", "Paused", 6), wire("hold", "paused", "Pause")), ["hold-exits"]],
  ["a board of another family", draw(panel, { type: "updateBoardMeta", meta: { family: "flow" } }), every],
]

const unclear: Row[] = [
  ["no arrowhead on the abort wire", draw(panel, aim("countdown-hold", "none")), ["triggers", "recovery", "hold-exits", "no-shortcut"]],
  ["no arrowhead on the reset wire", draw(panel, aim("hold-ready", "none")), ["triggers", "recovery", "exits", "no-shortcut"]],
  ["no arrowhead on the wire into Shown", draw(panel, aim("countdown-shown", "none")), ["terminal"]],
  ["two shapes with one state name", draw(panel, shape("second", "Hold", 6, { type: "ellipse" })),
    ["triggers", "recovery", "hold-exits", "exits", "no-shortcut"]],
  ["the question in a box that looks like a state", draw(panel, ...ask("Stage clear?", {}), wire("check", "countdown", "Yes"),
    wire("check", "ready", "No")), ["guard", "triggers", "exits", "no-shortcut", "guard-notation"]],
  ["a direct wire beside the decision", draw(decided, wire("ready", "countdown", "Start")), ["guard", "triggers", "no-shortcut", "guard-notation"]],
  ["two Yes exits", draw(panel, ...ask(), wire("check", "countdown", "Yes"), wire("check", "ready", "Yes")), ["guard", "guard-notation"]],
  ["two exits with no label", draw(panel, ...ask(), wire("check", "countdown"), wire("check", "ready")), ["guard", "guard-notation"]],
  ["a second wire into the decision", draw(decided, wire("idle", "check", "Select cue")), ["guard", "exits", "guard-notation"]],
]

// The same drawing, saved in the reverse order with every wire drawn from its other end.
const turned: Record<CanvasArrowDirection, CanvasArrowDirection> = { forward: "back", back: "forward", both: "both", none: "none" }
const mirrored = (board: Board) => valid({
  ...board, objects: [...board.objects].reverse(),
  connections: [...board.connections].reverse().map(line => ({ ...line, from: line.to, to: line.from, arrow: turned[connectionArrow(line)] })),
})

describe("the lighting panel is scored by fact, whichever way the writer draws it", () => {
  const fails = (_name: string, board: Board, broken: string[]) => {
    expect(failed(board)).toEqual(broken)
  }
  describe("the five boards of the scorer audit", () => void test.each(audited)("%s", fails))
  describe("a label or a mark can vary where the meaning stays the same", () => void test.each(varied)("%s", fails))
  describe("each drawing error fails the facts that it breaks", () => void test.each(wrong)("%s", fails))
  describe("a drawing that a reader can take two ways never proves a fact", () => void test.each(unclear)("%s", fails))

  test("a repeated destination in the rule cannot hide an extra exit", () => {
    const rule: BoardRule = {
      ...machine("Idle", "Ready", "Countdown", "Hold", "Shown"),
      expect: "exits", exits: [{ from: "Hold", to: ["Ready", "Ready"] }],
    }
    expect(matchesBoard(rule, panel)).toBe(true)
    expect(matchesBoard(rule, draw(panel, wire("hold", "idle", "Skip reset")))).toBe(false)
  })

  test("adding or removing any change of state fails a source check in both layouts", () => {
    // Toggle each directed pair once. A return to the same state can show a refusal.
    for (const { id: from } of panel.objects) for (const { id: to } of panel.objects) {
      if (from === to) continue
      const required = panel.connections.find(edge => edge.from.objectId === from && edge.to.objectId === to)
      for (const board of [panel, decided]) {
        // On the decision board, the Yes exit completes the guarded transition.
        const change = required
          ? cut(board === decided && required.id === "ready-countdown" ? "check-countdown" : required.id)
          : wire(from, to, "Other")
        const results = score(draw(board, change))
        expect(results.some(r => r.measure === "source" && !r.passed), `${from} to ${to}`).toBe(true)
      }
    }
  })

  test("a decision keeps every source match and changes only the layout match", () => {
    const results = score(decided)
    expect(results.map(result => result.id.slice(id.length + 1))).toEqual(every)
    expect(results.filter(result => !result.passed).map(result => result.measure)).toEqual(["layout"])
    expect(score(panel).filter(result => result.measure === "layout").map(result => result.passed)).toEqual([true])
  })

  test("the end a wire is drawn from and the saved order never change a result", () => {
    for (const [name, board, broken] of [...audited, ...varied, ...wrong, ...unclear]) {
      expect([name, failed(mirrored(board))]).toEqual([name, broken])
    }
  })
})

// The review queue drew these boards before the state rules existed. Each
// rule below states facts of that subject, as a rule in checks.ts states the
// facts of a source.
const slot = machine("Pending", "Booked", "Waitlisted")
const loan = machine("On loan", "Returned", "Overdue")
const kiln = machine("Firing", "Paused", "Cooling")
const help = machine("Open", "Resolved", "Withdrawn", "Archived")
const pump = machine("Standby", "Running", "Locked out", "Priming")

const subjects: Record<string, Record<string, BoardRule>> = {
  "sc-darkroom-slot": {
    "free day": { ...slot, expect: "guard", from: "Pending", to: "Booked", guard: "day free", opposite: "day full" },
    "full day": { ...slot, expect: "guard", from: "Pending", to: "Waitlisted", guard: "day full", opposite: "day free" },
    triggers: { ...slot, expect: "triggers", transitions: [
      { from: "Pending", to: "Booked", trigger: "Approve" },
      { from: "Pending", to: "Waitlisted", trigger: "Approve" },
      { from: "Waitlisted", to: "Booked", trigger: "Place opens" },
    ] },
    exits: { ...slot, expect: "exits", exits: [
      { from: "Pending", to: ["Booked", "Waitlisted"] }, { from: "Waitlisted", to: ["Booked"] }, { from: "Booked", to: [] },
    ] },
  },
  "sc-seed-loan-renewal": {
    triggers: { ...loan, expect: "triggers", transitions: [
      { from: "On loan", to: "Returned", trigger: "Return" },
      { from: "Overdue", to: "Returned", trigger: "Return" },
      { from: "On loan", to: "Overdue", trigger: "Due date passes" },
    ] },
    exits: { ...loan, expect: "exits", exits: [
      { from: "On loan", to: ["Returned", "Overdue"] }, { from: "Overdue", to: ["Returned"] }, { from: "Returned", to: [] },
    ] },
  },
  "sc-kiln-fault": {
    triggers: { ...kiln, expect: "triggers", transitions: [
      { from: "Firing", to: "Paused", trigger: "Fault" },
      { from: "Paused", to: "Firing", trigger: "Repair" },
      { from: "Paused", to: "Cooling", trigger: "Abort" },
      { from: "Firing", to: "Cooling", trigger: "Peak held" },
    ] },
    repair: { ...kiln, expect: "route", states: ["Firing", "Paused", "Firing"] },
    exits: { ...kiln, expect: "exits", exits: [{ from: "Firing", to: ["Paused", "Cooling"] }, { from: "Paused", to: ["Firing", "Cooling"] }] },
    terminal: { ...kiln, expect: "terminal", state: "Cooling", from: "Firing" },
  },
  "sc-help-request-end": {
    withdrawn: { ...help, expect: "terminal", state: "Withdrawn", from: "Open" },
    archived: { ...help, expect: "terminal", state: "Archived", from: "Resolved" },
    exits: { ...help, expect: "exits", exits: [{ from: "Open", to: ["Resolved", "Withdrawn"] }, { from: "Resolved", to: ["Open", "Archived"] }] },
  },
  "sc-pump-lockout": {
    recovery: { ...pump, expect: "route", states: ["Locked out", "Priming", "Standby", "Running"] },
    "no-shortcut": { ...pump, expect: "forbidden-path", from: "Locked out", to: "Standby", via: "Priming" },
    exits: { ...pump, expect: "exits", exits: [
      { from: "Standby", to: ["Running"] }, { from: "Running", to: ["Standby", "Locked out"] },
      { from: "Locked out", to: ["Priming"] }, { from: "Priming", to: ["Standby"] },
    ] },
  },
}

type Side = "A" | "B"
function reviewed(subject: string, side: Side) {
  const [comparison] = stateChanges.filter(item => item.id === subject)
  const [drawing] = comparison[side].filter(fragment => fragment.type === "canvas")
  return valid(drawing.asset)
}
const broken = (subject: string, board: Board) =>
  Object.entries(subjects[subject]).filter(([, rule]) => !matchesBoard(rule, board)).map(([name]) => name)

describe("the same rules score boards of other subjects", () => {
  test.each<[string, Side]>([
    ["sc-darkroom-slot", "A"], ["sc-darkroom-slot", "B"], ["sc-seed-loan-renewal", "A"], ["sc-seed-loan-renewal", "B"],
    ["sc-kiln-fault", "A"], ["sc-kiln-fault", "B"], ["sc-help-request-end", "A"], ["sc-help-request-end", "B"], ["sc-pump-lockout", "A"],
  ])("%s, version %s, shows every fact of its subject", (subject, side) => {
    expect(broken(subject, reviewed(subject, side))).toEqual([])
  })

  test("the bracket convention holds for the direct wire and never for the decision", () => {
    const convention: BoardRule = { ...slot, expect: "direct-guard", from: "Pending", to: "Booked", guard: "day free" }
    expect(matchesBoard(convention, reviewed("sc-darkroom-slot", "A"))).toBe(true)
    expect(matchesBoard(convention, reviewed("sc-darkroom-slot", "B"))).toBe(false)
  })

  test.each<[string, string, Side, Edit[], string[]]>([
    ["a No exit changed to Yes", "sc-darkroom-slot", "B", [relabel("free", "Yes")], ["free day", "full day"]],
    ["one condition on both direct wires", "sc-darkroom-slot", "A", [relabel("full", "Approve [day free]")], ["free day", "full day"]],
    ["Abort in place of Repair", "sc-kiln-fault", "A", [relabel("repair", "Abort")], ["triggers"]],
    ["a wire out of the final state", "sc-kiln-fault", "B", [wire("cooling", "firing", "Relight")], ["terminal"]],
    ["a renewal that leaves Overdue", "sc-seed-loan-renewal", "B", [cut("renew"), wire("late", "out", "Renew")], ["exits"]],
    ["a wire past the required state", "sc-pump-lockout", "A", [wire("locked", "standby", "Skip priming")], ["no-shortcut", "exits"]],
  ])("%s", (_name, subject, side, edits, facts) => {
    expect(broken(subject, draw(reviewed(subject, side), ...edits))).toEqual(facts)
  })
})

type StateRule = Extract<BoardRule, { family: "state-machine" }>

// The states and the other literals that a rule names.
function names(rule: StateRule): { states: string[]; literals: string[] } {
  switch (rule.expect) {
    case "guard":
      return { states: [rule.from, rule.to], literals: [rule.guard, ...(rule.opposite === undefined ? [] : [rule.opposite])] }
    case "direct-guard":
      return { states: [rule.from, rule.to], literals: [rule.guard] }
    case "triggers":
      return { states: rule.transitions.flatMap(move => [move.from, move.to]), literals: rule.transitions.map(move => move.trigger) }
    case "route":
      return { states: rule.states, literals: [] }
    case "exits":
      return { states: rule.exits.flatMap(exit => [exit.from, ...exit.to]), literals: [] }
    case "terminal":
      return { states: [rule.state, rule.from], literals: [] }
    case "forbidden-path":
      return { states: [rule.from, rule.to, rule.via], literals: [] }
    default: {
      const _exhaustive: never = rule
      return _exhaustive
    }
  }
}

test("a state rule names only states of its machine and literals of its source", () => {
  const declared = Object.entries(checks).flatMap(([subject, rules]) => Object.values(rules).flatMap(rule =>
    rule.kind === "board" && rule.family === "state-machine" ? [{ rule, source: sources.filter(item => item.id === subject)[0].source }] : []))
  expect(declared.length).toBeGreaterThan(0)
  for (const { rule, source } of declared) {
    for (const literal of names(rule).literals) expect(source).toContain(literal)
  }
  const local = Object.values(subjects).flatMap(rules => Object.values(rules)).flatMap(rule => rule.family === "state-machine" ? [rule] : [])
  for (const rule of [...declared.map(item => item.rule), ...local]) {
    expect(new Set(rule.machine).size).toBe(rule.machine.length)
    for (const state of names(rule).states) expect(rule.machine).toContain(state)
  }
})

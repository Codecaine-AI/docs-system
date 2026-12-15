import type { SequenceDocument, SequenceItem } from "@codecaine-ai/sequence/schema"
import { type Comparison, block, p } from "../case"

function sequence(id: string, names: string[], items: SequenceItem[]) {
  const doc: SequenceDocument = {
    version: 1, id, style: {},
    participants: names.map(name => ({ id: name.toLowerCase(), name, kind: "participant" })),
    items,
  }
  return block("sequence", { src: `${id}.sequence.json` }, undefined, doc)
}

const reply = (id: string, text: string): SequenceItem =>
  ({ kind: "message", id, from: "desk", to: "member", line: "return", text })

function loans(nested: boolean) {
  const lend = reply("lend", "Hands over drill")
  const deposit = reply("deposit", "Asks for $20 deposit")
  const waitlist = reply("waitlist", "Adds to waitlist")
  const outcome: SequenceItem = nested
    ? {
      kind: "fragment", id: "shelf-check", op: "alt",
      operands: [
        {
          guard: "drill on shelf",
          items: [{
            kind: "fragment", id: "deposit-check", op: "alt",
            operands: [{ guard: "deposit paid", items: [lend] }, { guard: "no deposit", items: [deposit] }],
          }],
        },
        { guard: "drill on loan", items: [waitlist] },
      ],
    }
    : {
      kind: "fragment", id: "shelf-check", op: "alt",
      operands: [
        { guard: "drill on shelf, deposit paid", items: [lend] },
        { guard: "drill on shelf, no deposit", items: [deposit] },
        { guard: "drill on loan", items: [waitlist] },
      ],
    }
  return [
    sequence("drill-loan", ["Member", "Desk", "Shelf"], [
      { kind: "message", id: "ask", from: "member", to: "desk", line: "sync", text: "Borrow drill" },
      { kind: "message", id: "find", from: "desk", to: "shelf", line: "sync", text: "Find drill" },
      { kind: "message", id: "status", from: "shelf", to: "desk", line: "return", text: "Drill status" },
      outcome,
    ]),
  ]
}

function checkIn(note: boolean) {
  const wait = "The hut waits 10 minutes after each call."
  const waitNote: SequenceItem = { kind: "note", id: "wait", anchor: "hut", side: "over", text: wait }
  return [
    sequence("hut-check-in", ["Hut", "Base", "Ranger"], [
      {
        kind: "fragment", id: "calls", op: "loop",
        operands: [{
          guard: "until answered, max 3 calls",
          items: [
            { kind: "message", id: "call", from: "hut", to: "base", line: "sync", text: "Evening check-in" },
            ...(note ? [waitNote] : []),
          ],
        }],
      },
      {
        kind: "fragment", id: "result", op: "alt",
        operands: [
          {
            guard: "Base answers",
            items: [{ kind: "message", id: "logged", from: "base", to: "hut", line: "return", text: "Check-in logged" }],
          },
          {
            guard: "no answer after 3 calls",
            items: [{ kind: "message", id: "alert", from: "hut", to: "ranger", line: "async", text: "Satellite text" }],
          },
        ],
      },
    ]),
    ...(note ? [] : [p(wait)]),
  ]
}

function mural(inTitle: boolean) {
  const need = "Needs Blue Pigment"
  return [
    block("workflow-tree", {
      lanes: [{ id: "wall", label: "Wall" }, { id: "paint", label: "Paint" }],
      nodes: [
        { id: "outline", lane: "wall", parents: [], status: "done", title: "Chalk the Mural Outline", points: [] },
        { id: "prime", lane: "wall", parents: ["outline"], status: "done",
          title: "Prime the Brick Wall", points: ["Two Coats Are Dry"] },
        { id: "mix", lane: "paint", parents: ["outline"], status: "active",
          title: inTitle ? "Mix Six Colors: " + need : "Mix the Six Colors",
          points: [...(inTitle ? [] : [need]), "Five Colors Are Ready"] },
        { id: "fill", lane: "wall", parents: ["prime", "mix"], status: "planned", title: "Paint the Mural", points: [] },
      ],
    }),
  ]
}

function cinema(decision: boolean) {
  return [
    block("workflow-tree", {
      lanes: [{ id: "roof", label: "Roof" }, { id: "trial", label: "Trial" }],
      nodes: [
        { id: "measure", lane: "roof", parents: [], status: "done",
          title: "Measure the Rooftop Wall", points: ["Wall Is Six Metres Wide"] },
        { id: "inflatable", lane: "trial", parents: ["measure"], status: "dropped",
          title: decision ? "Drop the Inflatable Screen" : "Test the Inflatable Screen",
          points: ["Wind Tipped It Twice"] },
        { id: "painted", lane: "roof", parents: ["measure"], status: "done",
          title: "Paint a Screen on the Wall", points: ["Two Coats of Matte White"] },
        { id: "screening", lane: "roof", parents: ["painted"], status: "planned",
          title: "Hold the First Screening", points: [] },
      ],
    }),
  ]
}

function printRun(nested: boolean) {
  const test = { text: "Pull a test print." }
  const retry = [
    { text: "If the marks do not line up, shift the screen and pull again." },
    { text: "Limit: 3 test prints. Then call the shop lead.", kind: "note" },
  ]
  return [
    block("process-outline", {
      steps: [{
        text: "Shirt Print Run",
        steps: [
          {
            text: "Printer",
            steps: [
              { text: "Tape a scrap shirt to the board." },
              ...(nested ? [{ ...test, steps: retry }] : [test, ...retry]),
              { text: "Print the 40 shirts." },
              { text: "Pass the shirts to the dryer operator." },
            ],
          },
          {
            text: "Dryer Operator",
            steps: [
              { text: "Cure each shirt at 160 °C for 60 seconds." },
              { text: "Fold and bag the shirts." },
            ],
          },
        ],
      }],
    }),
  ]
}

export const processDetail: Comparison[] = [
  {
    id: "pd-tool-library-loan",
    title: "Tool library loans",
    question: "A member with no deposit asks for a drill that is on the shelf. What does the desk do?",
    A: loans(true),
    B: loans(false),
  },
  {
    id: "pd-hut-radio-check",
    title: "Evening radio check",
    question: "Base stays silent tonight. How long does the hut wait after each call, and how many calls does it make before it texts the ranger?",
    A: checkIn(false),
    B: checkIn(true),
  },
  {
    id: "pd-schoolyard-mural",
    title: "Schoolyard mural",
    question: "Two jobs must finish before painting starts. Which one is still open, and what does it need?",
    A: mural(true),
    B: mural(false),
  },
  {
    id: "pd-rooftop-cinema",
    title: "Rooftop cinema screen",
    question: "The crew tried two kinds of screen. Which one did they give up, and why?",
    A: cinema(false),
    B: cinema(true),
  },
  {
    id: "pd-shirt-print-run",
    title: "Shirt print run",
    question: "The second test print is still out of line. What does the printer do next, and who cures the shirts after printing?",
    A: printRun(false),
    B: printRun(true),
  },
]

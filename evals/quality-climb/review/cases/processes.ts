import type { InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import type { SequenceDocument } from "@codecaine-ai/sequence/schema"
import { type Comparison, block, p, h, bullet, table, code } from "../case"

const coatReturn: InteractiveCanvasDocument = {
  schemaVersion: 1,
  id: "coat-return",
  mode: "diagram",
  family: "flow",
  objects: [
    {
      id: "check", type: "decision", text: "Loose button?", color: "blue",
      style: { shape: "diamond" },
      geometry: { x: 16, y: 16, width: 208, height: 112 },
    },
    {
      id: "mend", type: "process", text: "Resew button", color: "yellow",
      geometry: { x: 308, y: 44, width: 160, height: 56 },
    },
    {
      id: "steam", type: "process", text: "Steam coat", color: "teal",
      geometry: { x: 40, y: 204, width: 160, height: 56 },
    },
    {
      id: "hang", type: "process", text: "Hang on rack", color: "teal",
      geometry: { x: 40, y: 308, width: 160, height: 56 },
    },
  ],
  connections: [
    {
      id: "loose", label: "Yes",
      from: { objectId: "check", anchor: "right" }, to: { objectId: "mend", anchor: "left" },
    },
    {
      id: "secure", label: "No",
      from: { objectId: "check", anchor: "bottom" }, to: { objectId: "steam", anchor: "top" },
    },
    {
      id: "rejoin",
      from: { objectId: "mend", anchor: "bottom" }, to: { objectId: "steam", anchor: "right" },
    },
    {
      id: "finish",
      from: { objectId: "steam", anchor: "bottom" }, to: { objectId: "hang", anchor: "top" },
    },
  ],
}

const lunchOrder: SequenceDocument = {
  version: 1,
  id: "lunch-order",
  participants: [
    { id: "diner", name: "Diner", kind: "participant" },
    { id: "counter", name: "Counter", kind: "participant" },
    { id: "kitchen", name: "Kitchen", kind: "participant" },
  ],
  items: [
    { kind: "message", id: "send", from: "counter", to: "kitchen", line: "sync", text: "Order 18" },
    { kind: "message", id: "accept", from: "kitchen", to: "counter", line: "return", text: "Accepted" },
    { kind: "message", id: "ticket", from: "counter", to: "diner", line: "async", text: "Ticket 18" },
    { kind: "message", id: "ready", from: "kitchen", to: "counter", line: "async", text: "Ready" },
    { kind: "message", id: "call", from: "counter", to: "diner", line: "async", text: "Calls 18" },
  ],
  style: {},
}

export const processes: Comparison[] = [
  {
    id: "costume-coat-return",
    title: "Costume returns",
    question: "A coat comes back with a loose button. When does it rejoin the other coats?",
    A: [
      block("canvas", { src: "coat-return.canvas.json" }, undefined, coatReturn),
    ],
    B: [
      table(
        ["Button check", "Next step"],
        [
          ["Loose", "Resew the button."],
          ["Secure", "Go straight to steaming."],
        ],
      ),
      p("Steam every coat, then hang it on the rack."),
    ],
  },
  {
    id: "lunch-counter-ticket",
    title: "Lunch counter tickets",
    question: "Which kitchen messages trigger the ticket and the pickup call for order 18?",
    A: [
      block("process-outline", {
        steps: [{
          text: "Order 18",
          steps: [
            { text: "The counter sends order 18 to the kitchen." },
            { text: "The kitchen replies “Accepted”." },
            { text: "The counter gives the diner ticket 18." },
            { text: "The kitchen sends “Ready”." },
            { text: "The counter calls number 18." },
          ],
        }],
      }),
    ],
    B: [
      block("sequence", { src: "lunch-order.sequence.json" }, undefined, lunchOrder),
    ],
  },
  {
    id: "radio-clip-handoff",
    title: "Radio clip handoff",
    question: "How does a listener’s recording get from the producer’s inbox to the morning show?",
    A: [
      block("process-outline", {
        steps: [{
          text: "Morning Show Clip",
          steps: [
            { text: "The producer opens the recording in the inbox." },
            { text: "The producer trims it to 20 seconds." },
            { text: "The producer puts the clip in the show folder." },
            { text: "The host adds the clip to the playlist." },
            { text: "The host plays it after the weather report." },
          ],
        }],
      }),
    ],
    B: [
      block("process-outline", {
        steps: [{
          text: "Morning Show Clip",
          steps: [
            {
              text: "Producer",
              steps: [
                { text: "Opens the recording in the inbox." },
                { text: "Trims it to 20 seconds." },
                { text: "Puts the clip in the show folder." },
              ],
            },
            {
              text: "Host",
              steps: [
                { text: "Adds the clip to the playlist." },
                { text: "Plays it after the weather report." },
              ],
            },
          ],
        }],
      }),
    ],
  },
  {
    id: "bakery-rest-clock",
    title: "Dough rest times",
    question: "The baker finishes the first fold at 9:10. When can the second fold and shaping start?",
    A: [
      h("Earliest start times"),
      bullet("9:30 for the second fold."),
      bullet("10:00 for shaping."),
      p("After the first fold ends at 9:10, the dough rests for 20 minutes. The second fold takes 5 minutes and ends at 9:35. The dough then rests for 25 minutes."),
    ],
    B: [
      table(
        ["Time", "Batch schedule"],
        [
          ["9:10", "Finish the first fold. Rest for 20 minutes."],
          ["9:30", "Start the second fold. Fold for 5 minutes."],
          ["9:35", "Rest for 25 minutes."],
          ["10:00", "Start shaping."],
        ],
      ),
    ],
  },
  {
    id: "seed-tray-rescan",
    title: "Seed tray scans",
    question: "The nursery logged three scans this morning. Why did the tray count rise by only two?",
    A: [
      code("08:02  T7  counted\n08:05  T9  counted\n08:11  T7  skipped"),
      p("The scanner counts each tray ID once per day. The 08:11 scan repeats T7."),
    ],
    B: [
      p("The scanner counts each tray ID once per day."),
      table(
        ["Time", "Tray ID", "Result"],
        [
          ["08:02", "T7", "Counted"],
          ["08:05", "T9", "Counted"],
          ["08:11", "T7", "Skipped as a repeat"],
        ],
      ),
    ],
  },
]

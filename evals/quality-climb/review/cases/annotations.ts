import { type Comparison, block, code, h, p } from "../case"

const diving = p("Reef Cup scores a dive from five judges’ marks.")
const marks = "const marks = [6, 9, 8, 5, 7]"
const sort = "marks.sort((a, b) => a - b)"
const keep = "const kept = marks.slice(1, 4)"
const print = "console.log(kept)"
const order = "Put the lowest mark first."
const cut = "Drop both extremes."

const loom = p("Threadbell prints one line for each spool. Its reader matches the entire line, including punctuation.")
const report = "S03|T:08\nS04|B:02\nS05|T:11"
const tension = "T means the thread is too tight."
const breakage = "B means the thread broke."

const clock = p("Chimeleaf reads bells.ini. Move the evening bell to 19:30. Keep all other settings.")
const current = code("[morning]\ntime=08:00\nrings=3\n\n[evening]\ntime=19:00\nrings=2")
const update = h("Update")

const puzzle = p("Wordwick starts a round with 40 points. The player takes 3 hints. The scoreboard shows the remaining points.")
const cost = "const cost = hints * 4"
const score = "const left = points - cost"

const practice = p("Brassleaf assigns each band a rehearsal room and a start time. Replies follow request order.")
const fox = code('{"band":"Fox"}', "json")
const owl = code('{"band":"Owl"}', "json")
const elk = code('{"band":"Elk"}', "json")
const first = code('{"room":3,"start":"16:15"}', "json")
const second = code('{"room":1,"start":"17:45"}', "json")
const third = code('{"room":2,"start":"16:15"}', "json")

export const annotations: Comparison[] = [
  {
    id: "annotations-dive",
    title: "Diving scores",
    question: "Which version helps you predict which three marks the program prints and in what order?",
    A: [
      diving,
      block("code", {
        language: "javascript",
        annotations: [{ lines: "2", note: order }, { lines: "3", note: cut }],
      }, [marks, sort, keep, print].join("\n")),
    ],
    B: [diving, code([marks, `// ${order}`, sort, `// ${cut}`, keep, print].join("\n"), "javascript")],
  },
  {
    id: "annotations-spool",
    title: "Spool monitor",
    question: "Which version helps you copy the exact line for the broken thread?",
    A: [loom, code(report), p(`${tension} ${breakage}`)],
    B: [
      loom,
      block("code", {
        language: "text",
        annotations: [{ lines: "1,3", note: tension }, { lines: "2", note: breakage }],
      }, report),
    ],
  },
  {
    id: "annotations-bell",
    title: "Evening bell",
    question: "Which version helps you find the section and line to change in bells.ini?",
    A: [clock, h("Current bells.ini"), current, update, code("[morning]\ntime=08:00\nrings=3\n\n[evening]\ntime=19:30\nrings=2")],
    B: [clock, h("Current bells.ini"), current, update, code(" [evening]\n-time=19:00\n+time=19:30\n rings=2", "diff")],
  },
  {
    id: "annotations-hints",
    title: "Word puzzle hints",
    question: "Which version helps you work out the score after 5 hints instead of 3?",
    A: [puzzle, code(`${cost}\n${score}`, "javascript")],
    B: [puzzle, code(`const points = 40
const hints = 3
${cost}
${score}
console.log(left)`, "javascript")],
  },
  {
    id: "annotations-practice",
    title: "Band rehearsals",
    question: "Which version helps you find Band Owl’s room number and start time?",
    A: [practice, h("Band Fox"), fox, first, h("Band Owl"), owl, second, h("Band Elk"), elk, third],
    B: [practice, h("Requests"), fox, owl, elk, h("Responses"), first, second, third],
  },
]

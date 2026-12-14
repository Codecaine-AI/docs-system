import { type Comparison, block, code, h, p } from "../case"

const beads = p("Loomlet counts beads for a bracelet with 8 repeats.")
const pattern = "Each repeat uses 5 beads."
const clasp = "The clasp needs 2 extra beads."
const strand = "const strand = 8 * 5"
const total = "const beads = strand + 2"

const bins = p("Sortfin looks up parts bins by label.")
const blue = code("GET /bins/blue")
const green = code("GET /bins/green")
const found = code('200 OK\n{"label":"blue","parts":7}')
const missing = code('404 Not Found\n{"label":"green","error":"unknown"}')

const kiln = p("Emberdial reads kiln.ini. The test kiln needs a limit of 900 °C.")
const current = code("[test]\nlimit_c = 800\n\n[studio]\nlimit_c = 1100")
const before = h("Current kiln.ini")
const after = h("Update")

const scan = code("mossbox scan tray-4", "bash")
const sprouts = "sprouted  18"
const seeds = "dormant    5"
const gaps = "empty      3"
const growing = "Ready to move"
const waiting = "Keep in tray"
const vacant = "Add a seed"

const cartons = p("Eggloop packs 31 eggs into cartons of 6. It sets loose eggs aside.")
const result = code("Full cartons: 5\nLoose eggs: 1")

export const examples: Comparison[] = [
  {
    id: "examples-bracelet",
    title: "Bracelet supplies",
    question: "Which version helps you calculate how many beads you need for 10 repeats?",
    A: [beads, code(`// ${pattern}\n${strand}\n// ${clasp}\n${total}`, "javascript")],
    B: [beads, code(`${strand}\n${total}`, "javascript"), p(`${pattern} ${clasp}`)],
  },
  {
    id: "examples-bin-lookup",
    title: "Parts bin lookup",
    question: "Which version helps you find the status and error value for the green bin?",
    A: [bins, h("Requests"), blue, green, h("Responses"), found, missing],
    B: [bins, h("Blue Bin"), blue, found, h("Green Bin"), green, missing],
  },
  {
    id: "examples-kiln-limit",
    title: "Kiln temperature limits",
    question: "Which version helps you update the test kiln while keeping the studio limit unchanged?",
    A: [kiln, before, current, after, code(" [test]\n-limit_c = 800\n+limit_c = 900", "diff")],
    B: [kiln, before, current, after, code("[test]\nlimit_c = 900\n\n[studio]\nlimit_c = 1100")],
  },
  {
    id: "examples-seed-tray",
    title: "Seed tray scan",
    question: "Which version helps you decide how many cells need a new seed?",
    A: [
      scan,
      code(`${sprouts}\n${seeds}\n${gaps}`),
      p(`Sprouted: ${growing}. Dormant: ${waiting}. Empty: ${vacant}.`),
    ],
    B: [
      scan,
      code(`${sprouts}  ← ${growing}\n${seeds}  ← ${waiting}\n${gaps}  ← ${vacant}`),
    ],
  },
  {
    id: "examples-egg-cartons",
    title: "Packing eggs",
    question: "Which version helps you predict both counts for 35 eggs?",
    A: [
      cartons,
      block("pseudocode", {}, `eggs = 31
full = round down (eggs / 6)
loose = eggs - full * 6
print "Full cartons:", full
print "Loose eggs:", loose`),
      result,
    ],
    B: [
      cartons,
      code(`const eggs = 31
const full = Math.floor(eggs / 6)
const loose = eggs - full * 6
console.log("Full cartons:", full)
console.log("Loose eggs:", loose)`, "javascript"),
      result,
    ],
  },
]

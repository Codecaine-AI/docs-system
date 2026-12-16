import { type Comparison, block, bullet, code, h, p } from "../case"

const rentals = p("Skatebank returns one reply per reservation, in request order.")
const ash = code("GET /rentals/ash")
const bay = code("GET /rentals/bay")
const elm = code("GET /rentals/elm")
const ready = code('200 OK\n{\n  "size": 38,\n  "locker": 12\n}')
const delayed = code('409 Conflict\n{\n  "error": "size_unavailable",\n  "retry_at": "15:40"\n}')
const held = code('200 OK\n{\n  "size": 41,\n  "locker": 19\n}')

const print = code("leafpress print batch-7", "bash")
const receipt = "QUEUED batch-7\nSENT batch-7\nDONE batch-7 48\nIDLE press-2"
const proof = "DONE confirms printing"

const banners = p("Flagfold cuts two strips per banner. All lengths are in centimetres.")
const inputs = ["count = 6", "width = 40", "hem = 3"]
const cuts = [
  "const tops = count * (width + 2 * hem)",
  "const bases = count * (width + hem)",
  "const total = tops + bases",
]
const note = `// ${inputs.join(", ")}`

const signs = p("The museum changed its room labels. Review each new label with its matching print sample.")
const edits = [
  { path: "labels/east.txt", text: "Fossils" },
  { path: "labels/west.txt", text: "Minerals" },
  { path: "proofs/east.txt", text: "E • Fossils" },
  { path: "proofs/west.txt", text: "W • Minerals" },
]

const packed = p("The packer makes 6 full sets, leaves 5 cards loose and uses 12 seals.")
const packs = p("Pinepost packs 53 cards in sets of 8. Each full set needs 2 seals. Loose cards need none.")

export const exampleContext: Comparison[] = [
  {
    id: "ec-skates",
    title: "Skate reservations",
    question: "What error did Bay receive, and when can Bay try again?",
    A: [rentals, h("Requests"), ash, bay, elm, h("Replies"), ready, delayed, held],
    B: [rentals, h("Ash"), ash, ready, h("Bay"), bay, delayed, h("Elm"), elm, held],
  },
  {
    id: "ec-print",
    title: "Print receipt",
    question: "Which exact line proves that batch-7 finished printing?",
    A: [print, h(proof), code(receipt)],
    B: [print, block("code", { language: "text", annotations: [{ lines: "3", note: proof }] }, receipt)],
  },
  {
    id: "ec-banners",
    title: "Banner strips",
    question: "How many centimetres of fabric do the two strips together require for all six banners?",
    A: [banners, code([note, cuts[0], note, cuts[1], cuts[2]].join("\n"), "javascript")],
    B: [banners, ...inputs.map(bullet), code(cuts.join("\n"), "javascript")],
  },
  {
    id: "ec-labels",
    title: "Museum signs",
    question: "Which two file paths should you open to review the west room label and its print sample?",
    A: [signs, ...edits.flatMap(({ path, text }) => [h(path), code(text)])],
    B: [signs, block("file-explorer", { entries: edits.map(({ path, text }) => ({ path, note: `\`${text}\`` })) })],
  },
  {
    id: "ec-seals",
    title: "Card sets",
    question: "How many seals will the packer need for 63 cards?",
    A: [packs, block("pseudocode", {}, "cards = 53\nsets = round down (cards / 8)\nloose = cards − sets × 8\nseals = sets × 2"), packed],
    B: [packs, code("53 ÷ 8 = 6 full sets (round down)\n53 − 6 × 8 = 5 loose cards\n6 × 2 = 12 seals"), packed],
  },
]

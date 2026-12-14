import { type Comparison, block, p, h, bullet, table, code } from "../case"

const crop = {
  name: "Crop",
  source: { path: "src/photo.ts", symbol: "Crop" },
  fields: [
    { name: "x", type: "number", description: "Pixels from the left edge." },
    { name: "y", type: "number", description: "Pixels from the top edge." },
    { name: "width", type: "number", description: "At least one pixel." },
    { name: "height", type: "number", description: "At least one pixel." },
  ],
  example: JSON.stringify({ x: 40, y: 10, width: 120, height: 80 }),
}
const cropRule = "Measure from the original photo, even when the preview is smaller."

const seatNumber = "C4"
const seat = { name: "seat", type: "string", description: "Row letter and seat number." }
const checks = [
  {
    name: "boxOffice.isOpen",
    kind: "query",
    description: "Returns true if the seat is free.",
    params: [seat],
    returns: "boolean",
    exampleCall: `boxOffice.isOpen("${seatNumber}")`,
  },
  {
    name: "boxOffice.isMine",
    kind: "query",
    description: "Returns true if you hold the seat.",
    params: [seat],
    returns: "boolean",
    exampleCall: `boxOffice.isMine("${seatNumber}")`,
  },
]
const changes = [
  {
    name: "boxOffice.hold",
    kind: "action",
    description: "Holds a free seat for you. Returns false if anyone already holds it.",
    params: [seat],
    returns: "boolean",
    exampleCall: `boxOffice.hold("${seatNumber}")`,
  },
  {
    name: "boxOffice.release",
    kind: "action",
    description: "Frees a seat you hold. Returns false if you do not hold it.",
    params: [seat],
    returns: "boolean",
    exampleCall: `boxOffice.release("${seatNumber}")`,
  },
]
const start = `Seat ${seatNumber} is free when the examples start.`

const fee = `function fee(minutes: number) {
  if (minutes <= 15) return 0
  return 2 * Math.ceil((minutes - 15) / 30)
}`
const rates = "Parking is free for 15 minutes. Each additional half hour costs $2, even if you use only part of it."

export const reference: Comparison[] = [
  {
    id: "caption-patch",
    title: "Caption timing fix",
    question: "Which files should you review together to check how the player handles overlapping captions?",
    A: [
      block("file-explorer", {
        title: "Caption timing fix",
        entries: [
          { path: "player/clock.ts", change: "modified", note: "Round to milliseconds" },
          { path: "player/cues.ts", change: "modified", note: "Keep both captions" },
          { path: "tests/clock.test.ts", change: "modified", note: "Check rounding" },
          { path: "tests/overlap.vtt", change: "added", note: "Two captions at once" },
          { path: "tests/cues.test.ts", change: "added", note: "Check both stay visible" },
        ],
      }),
    ],
    B: [
      table(["File", "Change", "Purpose"], [
        ["player/cues.ts", "Modified", "Keep both captions"],
        ["tests/overlap.vtt", "Added", "Two captions at once"],
        ["tests/cues.test.ts", "Added", "Check both stay visible"],
        ["player/clock.ts", "Modified", "Round to milliseconds"],
        ["tests/clock.test.ts", "Modified", "Check rounding"],
      ]),
    ],
  },
  {
    id: "festival-map",
    title: "Festival map files",
    question: "Where do you correct a gate location and check the result for print?",
    A: [
      h("Edit the source files"),
      bullet("map/gates.csv holds the gate coordinates."),
      bullet("map/labels.csv holds the display names."),
      h("Check the generated maps"),
      bullet("out/map.pdf goes to the printer."),
      bullet("out/map.svg goes on the website."),
    ],
    B: [
      block("file-tree", {
        entries: [
          { path: "map/", note: "Edit the source files" },
          { path: "map/gates.csv", note: "Gate coordinates" },
          { path: "map/labels.csv", note: "Display names" },
          { path: "out/", note: "Check the generated maps" },
          { path: "out/map.pdf", note: "For the printer" },
          { path: "out/map.svg", note: "For the website" },
        ],
      }),
    ],
  },
  {
    id: "photo-crop",
    title: "Photo crop coordinates",
    question: "What x and y do you save for a crop starting at (20, 5) on a half-size preview?",
    A: [block("state-shape", { ...crop, description: cropRule })],
    B: [p(cropRule), block("state-shape", crop)],
  },
  {
    id: "seat-hold",
    title: "Seat reservations",
    question: `Which call tells you whether you hold ${seatNumber} without changing the reservation?`,
    A: [
      p(start),
      block("interaction-surface", { title: "Check seats", operations: checks }),
      block("interaction-surface", { title: "Change holds", operations: changes }),
    ],
    B: [
      p(start),
      block("interaction-surface", { title: "Seat reservations", operations: [...checks, ...changes] }),
    ],
  },
  {
    id: "parking-fee",
    title: "Parking fees",
    question: "Why does a 46-minute stay cost twice as much as a 45-minute stay?",
    A: [
      p(rates),
      code(fee, "typescript"),
      table(["Minutes parked", "Fee"], [
        ["15", "$0"],
        ["16", "$2"],
        ["45", "$2"],
        ["46", "$4"],
      ]),
    ],
    B: [
      p(rates),
      code(`${fee}

fee(15) // $0
fee(16) // $2
fee(45) // $2
fee(46) // $4`, "typescript"),
    ],
  },
]

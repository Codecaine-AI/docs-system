import { type Comparison, code, h, p, table, section, block } from "../case"

const fields = [
  ["Show", "Production title"],
  ["Venue", "Theater name"],
  ["Date", "Performance date"],
  ["Doors", "When the lobby opens"],
  ["House", "When seating starts"],
  ["Curtain", "When the show starts"],
  ["Interval", "Break length in minutes"],
  ["Close", "When the building closes"],
]
const screen = code(`Show      River Song
Venue     Fox Hall
Date      12 May
Doors     18:00
House     18:30
Curtain   19:00
Interval  15
Close     22:00`)
const fieldColumns = ["Field", "Meaning"]

const returns = [
  ["Prints", "Use the blue slot."],
  ["Books", "Use the green slot (red on Sundays)."],
]
const maps = "Use the flat tray."
const note = "Wet maps"
const steps = "Lay the map flat on a dry board. Write its number on a slip. Take the board and slip to the desk."

const kits = [
  ["Kit", "Mic", "Light", "Tripod", "Case"],
  ["Ash", "Yes", "Yes", "No", "Yes"],
  ["Bay", "Yes", "No", "Yes", "Yes"],
  ["Elm", "Yes", "Yes", "Yes", "No"],
  ["Oak", "No", "Yes", "Yes", "Yes"],
  ["Yew", "Yes", "Yes", "No", "No"],
]

const stalls = [
  { hall: "East", rows: [["Bloom", "12"], ["Dune", "16"], ["Reed", "18"]] },
  { hall: "West", rows: [["Bloom", "23"], ["Dune", "24"], ["Reed", "28"]] },
  { hall: "South", rows: [["Bloom", "31"], ["Dune", "35"], ["Reed", "39"]] },
]
const stallColumns = ["Shop", "Stall"]

const bins = [
  ["Cotton", "Blue"],
  ["Denim", "Gray"],
  ["Felt", "Gold"],
  ["Linen", "Blue"],
  ["Silk", "Gold"],
  ["Wool", "Gray"],
]

export const referenceDensity: Comparison[] = [
  {
    id: "rd-show",
    title: "Theater booking screen",
    question: "What does House mean on this screen, and when does it happen?",
    A: [screen, table(fieldColumns, [...fields].sort(([a], [b]) => a.localeCompare(b)))],
    B: [screen, table(fieldColumns, fields)],
  },
  {
    id: "rd-returns",
    title: "Archive returns",
    question: "How do you return a wet map?",
    A: [table(["Item", "Return instructions"], [...returns, ["Maps", maps], [note, steps]])],
    B: [
      block("structured-table", { columns: ["Item", "Return instructions"], rows: [...returns, ["Maps", [
        { insert: maps + " See " }, { insert: note, attributes: { link: "#review-wet" } }, { insert: "." },
      ]]] }),
      section("wet", note), p(steps),
    ],
  },
  {
    id: "rd-kits",
    title: "Film kits",
    question: "Which kit has a mic, a light and a tripod?",
    A: [table(kits[0], kits.slice(1))],
    B: [table(kits.map(row => row[0]), kits[0].slice(1).map((_, i) => kits.map(row => row[i + 1])))],
  },
  {
    id: "rd-stalls",
    title: "Market stalls",
    question: "What are the stall numbers for Reed in the East and South halls?",
    A: stalls.flatMap(({ hall, rows }) => [h(hall), table(stallColumns, rows)]),
    B: [table(["Hall", ...stallColumns], stalls.flatMap(({ hall, rows }) => rows.map(row => [hall, ...row])))],
  },
  {
    id: "rd-bins",
    title: "Fabric sorting",
    question: "Which bin takes linen, and which other fabric goes there?",
    A: [table(["Bin", "Fabric"], bins.map(([fabric, bin]) => [bin, fabric]))],
    B: [table(["Fabric", "Bin"], bins)],
  },
]

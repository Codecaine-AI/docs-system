import { type Comparison, block, h, p } from "../case"

// The two plant cards hold the same rows in the same order. Only the row text differs.
const plantCard = ([card, photo, name, row, icon, due, button, other, date, notes]: string[]) => block("component-tree", {
  nodes: [{
    text: card,
    nodes: [
      { text: photo },
      { text: name },
      {
        text: row,
        nodes: [
          { text: icon },
          { text: due, kind: "branch", nodes: [{ text: button }] },
          { text: other, kind: "branch", nodes: [{ text: date }] },
        ],
      },
      { text: notes },
    ],
  }],
})

const seatHook = "useSeatMap(showId)"
const seatPicker = (hookRow: boolean) => block("component-tree", {
  nodes: [{
    text: "<SeatPicker>",
    nodes: [
      ...(hookRow ? [{ text: seatHook, kind: "hook", comment: "Returns seats and loading" }] : []),
      { text: "<ScreenLabel />" },
      { text: "loading", kind: "branch", nodes: [{ text: "<SeatSkeleton />" }, { text: "<PriceLegend />" }] },
      { text: "else", kind: "branch", nodes: [{ text: "<SeatGrid seats={seats} />" }, { text: "<PriceLegend />" }] },
      { text: "<ConfirmButton />" },
    ],
  }],
})

// Each source is the line where the caller writes the call. The top frame cites its own first line.
const tideFault = "fails when a station has no time zone"
const tideExport = (markRow: boolean) => block("call-stack", {
  frames: [{
    text: "exportTides()",
    source: "src/export.ts:14",
    frames: [
      { text: "loadStation()", source: "src/export.ts:16" },
      {
        text: "buildTable()",
        source: "src/export.ts:19",
        frames: [
          {
            text: "toLocalTime()",
            ...(markRow ? { change: "modified", comment: `Now ${tideFault}` } : {}),
            source: "src/table.ts:41",
          },
          { text: "roundHeight()", source: "src/table.ts:44" },
        ],
      },
      { text: "writeCsv()", source: "src/export.ts:23" },
    ],
  }],
})

const lunchRule = "Only class meal counts leave the school. Pupil names and allergy lists stay."
const lunchSteps = [
  { name: "Order form", owner: "School", detail: "Collects each pupil's meal choice.", uses: "Meal choices" },
  {
    name: "Allergy check", owner: "School",
    detail: "Removes meals that match a pupil's allergy list, then counts meals per class.",
    uses: "Class meal counts",
  },
  { name: "Kitchen plan", owner: "Caterer", detail: "Turns class meal counts into a cooking list.", uses: "Cooking list" },
  { name: "Delivery run", owner: "Caterer", detail: "Packs one crate for each class." },
]
function lunchOrders(nested: boolean) {
  if (!nested) return block("stack", {
    nodes: lunchSteps.map(({ name, owner, detail, uses }) => ({ name, badge: owner, detail, ...(uses ? { uses } : {}) })),
    boundaries: [{ after: "Allergy check", rule: lunchRule }],
  })
  // The arrow between the two owners carries the label of the last school step.
  const owned = (owner: string, exit?: string) => {
    const steps = lunchSteps.filter(step => step.owner === owner)
    return {
      name: owner,
      ...(exit ? { uses: exit } : {}),
      children: steps.map(({ name, detail, uses }, index) =>
        ({ name, detail, ...(uses && index < steps.length - 1 ? { uses } : {}) })),
    }
  }
  return block("stack", {
    nodes: [owned("School", "Class meal counts"), owned("Caterer")],
    boundaries: [{ after: "School", rule: lunchRule }],
  })
}

const toolLibrary = p("The tool library runs this loop on each pile of returned tools.")
const loopStart = ["set checkedIn to 0", "for each tool in pile", "  check the tool for damage", "  if the tool is damaged"]
const loopOld = ["    leave the loop"]
const loopNew = ["    move the tool to the repair shelf", "    skip to the next tool"]
const loopEnd = ["  mark the tool as available", "  add 1 to checkedIn", "return checkedIn"]
const steps = (...lines: string[][]) => block("pseudocode", {}, lines.flat().join("\n"))
const mark = (marker: string, lines: string[]) => lines.map(line => marker + line)

export const codeTraces: Comparison[] = [
  {
    id: "ct-plant-card",
    title: "Plant care card",
    question: "When a plant needs water, what replaces the next watering date, and what else does the watering row show?",
    A: [plantCard([
      "Plant card", "Plant photo", "Plant name", "Watering row", "Drop icon",
      "Plant needs water", "Water now button", "Otherwise", "Next watering date", "Care notes link",
    ])],
    B: [plantCard([
      "<PlantCard>", "<PlantPhoto />", "<PlantName />", "<WateringRow>", "<DropIcon />",
      "plant.needsWater", "<WaterNowButton />", "else", "<NextWateringDate />", "<CareNotesLink />",
    ])],
  },
  {
    id: "ct-seat-picker",
    title: "Cinema seat picker",
    question: "Which hook tells the seat picker that the seats are still loading, and which three components show both during loading and after it?",
    A: [seatPicker(true)],
    B: [p(`SeatPicker calls ${seatHook}. The hook returns seats and loading.`), seatPicker(false)],
  },
  {
    id: "ct-tide-export",
    title: "Tide table export",
    question: "Which call did this change break, which file and line does the page give for that call, and which function makes it?",
    A: [p(`This change modified the toLocalTime() call. The call now ${tideFault}.`), tideExport(false)],
    B: [tideExport(true)],
  },
  {
    id: "ct-lunch-orders",
    title: "School lunch orders",
    question: "Which organization runs the allergy check, and may the caterer see a pupil's allergy list?",
    A: [lunchOrders(true)],
    B: [lunchOrders(false)],
  },
  {
    id: "ct-tool-returns",
    title: "Tool library returns",
    question: "Three tools come back and only the second is damaged. How many tools does the loop count as checked in before the change, and how many after it?",
    A: [
      toolLibrary,
      h("Before the Change"),
      steps(loopStart, loopOld, loopEnd),
      h("After the Change"),
      steps(loopStart, loopNew, loopEnd),
    ],
    B: [
      toolLibrary,
      block("pseudocode", { diff: true },
        [...mark(" ", loopStart), ...mark("-", loopOld), ...mark("+", loopNew), ...mark(" ", loopEnd)].join("\n")),
    ],
  },
]

import { type Comparison, block, bullet, h, p, table } from "../case"

// Every chart here is the native chart block. A reader gets each fact from
// drawn labels or adjacent text, never from a tooltip.

const rentals = {
  chartType: "bar",
  title: "Kayak rentals on Tuesday",
  summary: "Each dock reported its rentals at closing time.",
  // The accent puts a drawn count on this dock in both orientations.
  focal: "Cove",
  y: { label: "Kayaks" },
}
const docks = {
  categories: ["Reed", "Cove", "Sand", "Pine", "Gull"],
  series: [{ name: "Rentals", values: [12, 0, 7, 15, 4] }],
}

const hikers = block("chart", {
  chartType: "line",
  title: "Hikers counted at Heron Gate",
  summary: "The weekend counts were the highest of the week.",
  y: { label: "Hikers", min: 0 },
  data: {
    xType: "category",
    x: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
    series: [{ name: "Hikers", values: [18, 0, 12, 21, null, 30, 24] }],
  },
})
const gap = "A break in the line means the counter sent no reading that day. A point on the 0 line is a count of zero."

// Six weeks keeps the written list inside the list-length rule.
const weeks = [1, 2, 3, 4, 5, 6]
const canteens = [
  { name: "Mill", values: [42, 47, 44, 51, 46, 53] },
  { name: "Quay", values: [38, 45, 48, 43, 49, 50] },
  { name: "Dock", values: [27, 31, 29, 36, 33, 38] },
  { name: "Yard", values: [24, 26, 32, 30, 35, 34] },
]
const soup = block("chart", {
  chartType: "line",
  title: "Soup servings sold each week",
  summary: "All four canteens sold more soup in week 6 than in week 1.",
  x: { label: "Week" },
  y: { label: "Servings" },
  // Category x values draw one tick per week. A number axis adds half-week ticks.
  data: { xType: "category", x: weeks.map(String), series: canteens },
})

const bays = block("chart", {
  chartType: "heatmap",
  title: "Free bays at four car parks",
  summary: "Every car park has the fewest free bays at noon.",
  data: {
    rows: ["North", "South", "East", "West"],
    cols: ["10 am", "Noon", "2 pm", "4 pm"],
    values: [
      [46, 12, 20, 38],
      [30, 0, 9, 25],
      [52, 18, null, 33],
      [15, 4, 7, 11],
    ],
  },
})
const key = p("Each number is a count of free bays. A 0 means the car park is full. A dashed empty cell means the car park is closed.")

const setup = block("chart", {
  chartType: "gantt",
  title: "Harvest fair setup",
  summary: "Three crews set up the fair from September 1 to September 9.",
  data: {
    tasks: [
      { id: "tents", task: "Tents", start: "2027-09-01", end: "2027-09-05" },
      { id: "wiring", task: "Wiring", start: "2027-09-03", end: "2027-09-07" },
      { id: "stalls", task: "Stalls", start: "2027-09-05", end: "2027-09-09" },
    ],
  },
})
const due = {
  summary: "The fair office set three deadlines during setup.",
}
const deadlines = [
  { id: "permit", date: "2027-09-02", label: "Permit, Sep 2" },
  { id: "fire-check", date: "2027-09-04", label: "Fire check, Sep 4" },
  { id: "food-list", date: "2027-09-08", label: "Food list, Sep 8" },
]

export const chartValues: Comparison[] = [
  {
    id: "cv-kayak-rentals",
    title: "Kayak dock rentals",
    question: "How many kayaks did Cove rent out on Tuesday, and which dock rented out the most?",
    A: [block("chart", { ...rentals, data: docks })],
    B: [block("chart", { ...rentals, data: { ...docks, orientation: "horizontal" } })],
  },
  {
    id: "cv-heron-gate-hikers",
    title: "Trail counter log",
    question: "On which day did the counter record zero hikers, and on which day is the reading missing?",
    A: [hikers, block("callout", { tone: "info" }, gap)],
    B: [hikers, p(gap)],
  },
  {
    id: "cv-canteen-soup",
    title: "Canteen soup sales",
    question: "How many servings did Mill sell in week 5, and how many did Quay sell in week 3?",
    A: [
      soup,
      table(["Week", ...canteens.map(canteen => canteen.name)],
        weeks.map((week, i) => [String(week), ...canteens.map(canteen => String(canteen.values[i]))])),
    ],
    B: [
      soup,
      ...weeks.map((week, i) => {
        const [mill, quay, dock, yard] = canteens.map(canteen => canteen.values[i])
        return bullet(`In week ${week}, Mill sold ${mill}, Quay ${quay}, Dock ${dock} and Yard ${yard}.`)
      }),
    ],
  },
  {
    id: "cv-car-park-bays",
    title: "Car park free bays",
    question: "Which car park was closed at 2 pm, and which car park was full at noon?",
    A: [bays, key],
    B: [key, bays],
  },
  {
    id: "cv-harvest-fair-deadlines",
    title: "Harvest fair setup",
    question: "Which deadline falls while both the tent crew and the wiring crew are at work, and on what date?",
    A: [
      setup,
      h("Fair Deadlines"),
      p(due.summary),
      ...deadlines.map(({ label }) => bullet(label)),
    ],
    B: [
      setup,
      block("chart", {
        ...due,
        chartType: "timeline",
        title: "Fair deadlines",
        data: { events: deadlines.map(deadline => ({ ...deadline, milestone: true })) },
      }),
    ],
  },
]

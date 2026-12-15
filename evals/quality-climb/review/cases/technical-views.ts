import { type Comparison, block, h, p } from "../case"

const printRun = (markFrame: boolean) => block("call-stack", {
  frames: [{
    text: "printBadges()",
    frames: [
      { text: "loadRoster()" },
      {
        text: "makeBadge()",
        frames: [
          { text: "fitName()" },
          { text: "drawLogo()", ...(markFrame ? { comment: "Fails first" } : {}) },
        ],
      },
      { text: "closeJob()" },
    ],
  }],
})

const counters = [
  { name: "Door sensor", badge: "Gallery", uses: "Entry times" },
  { name: "Hourly counter", badge: "Gallery", uses: true },
  { name: "Report inbox", badge: "City", uses: "Hourly totals" },
  { name: "Visitor chart", badge: "City" },
]
const transfer = "Only hourly totals can leave the gallery."

const stopFields = [
  { name: "bay", type: "string" },
  { name: "gate", type: "string | null", required: false },
]
const trip = {
  name: "ShuttleTrip",
  source: { path: "src/trip.ts", symbol: "ShuttleTrip" },
  fields: [
    { name: "pickup", type: "Stop", fields: stopFields },
    { name: "dropoff", type: "Stop", fields: stopFields },
  ],
  example: JSON.stringify({ pickup: { bay: "C" }, dropoff: { bay: "A", gate: null } }),
}
const gateRule = "An omitted gate means the driver must check the gate number. A null gate means there is no gate."

function lockerCall(method: string, kind: "query" | "action", description: string) {
  return {
    name: `locker.${method}`, kind, description,
    params: [{ name: "id", type: "string", description: "Locker number." }],
    returns: "boolean",
    exampleCall: `locker.${method}("B7")`,
  }
}
const vacant = lockerCall("isEmpty", "query", "Checks whether the locker is empty.")
const store = lockerCall("store", "action", "Puts a parcel in an empty locker.")
const ready = lockerCall("isReady", "query", "Checks whether the parcel is ready for collection.")
const collect = lockerCall("collect", "action", "Records that the customer took the parcel.")

export const technicalViews: Comparison[] = [
  {
    id: "tv-pottery-waitlist",
    title: "Pottery class booking",
    question: "When does the class card hide the Book button but still let you join the waitlist?",
    A: [
      h("Seats available"),
      p("The class card shows the date and the Book button."),
      h("Class full, waitlist open"),
      p("The class card shows the date and the Join waitlist button."),
      h("Class full, waitlist closed"),
      p("The class card shows the date and the Sold out label."),
    ],
    B: [
      block("component-tree", {
        nodes: [{
          text: "Class card",
          nodes: [
            { text: "Date" },
            { text: "Seats available", kind: "branch", nodes: [{ text: "Book button" }] },
            { text: "Class full, waitlist open", kind: "branch", nodes: [{ text: "Join waitlist button" }] },
            { text: "Class full, waitlist closed", kind: "branch", nodes: [{ text: "Sold out label" }] },
          ],
        }],
      }),
    ],
  },
  {
    id: "tv-badge-print-failure",
    title: "Conference badge printing",
    question: "Which call fails first, and which function calls it directly?",
    A: [printRun(true)],
    B: [p("drawLogo() fails first."), printRun(false)],
  },
  {
    id: "tv-gallery-counts",
    title: "Gallery visitor reports",
    question: "Which two components send and receive the data that leaves the gallery, and what can they transfer?",
    A: [p(transfer), block("stack", { nodes: counters })],
    B: [block("stack", { nodes: counters, boundaries: [{ after: "Hourly counter", rule: transfer }] })],
  },
  {
    id: "tv-shuttle-gates",
    title: "Shuttle route",
    question: "At which stop must the driver check the gate number, and which stop has no gate?",
    A: [block("state-shape", { ...trip, description: gateRule })],
    B: [block("state-shape", trip), p(gateRule)],
  },
  {
    id: "tv-parcel-collection",
    title: "Parcel lockers",
    question: "Which two calls check whether the parcel in B7 is ready and then record its collection?",
    A: [
      block("interaction-surface", { title: "Read locker status", operations: [vacant, ready] }),
      block("interaction-surface", { title: "Change locker status", operations: [store, collect] }),
    ],
    B: [
      block("interaction-surface", { title: "Store a parcel", operations: [vacant, store] }),
      block("interaction-surface", { title: "Collect a parcel", operations: [ready, collect] }),
    ],
  },
]

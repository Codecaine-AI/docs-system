import { type Comparison, block, bullet, code, group, h, p, table } from "../case"

const draft = p("In Finch, you can undo any change to the seating plan.")
const room = p("Select Birch Hall.")
const rows = bullet("Check that the map shows eight rows.")
const aisle = p("Turn on the center aisle.")
const gap = bullet("Check for a gap between seats 4 and 5.")
const stage = p("Move the stage to the north wall.")
const facing = bullet("Check that the seat arrows point north.")

const roll = bullet("Load the blue roll in the Minnow label maker.")
const feed = bullet("Press Feed. Check for a green light.")
const remedy = p("If the light stays amber, close the lid until it clicks and press Feed again.")
const sample = bullet("Print a sample label.")
const align = bullet("Check that the border fits on the label.")

const log = p("The Bramble ticket desk counted these cases in June.")
const columns = ["Symptom", "Cases", "Fix"]
const blank = ["Blank pass", "32", "Reload the roll."]
const date = ["Date missing", "14", "Set the clock."]
const faint = ["Faint ink", "48", "Change the ribbon."]
const logo = ["Logo clipped", "2", "Use a wide roll."]
const skew = ["Slanted text", "23", "Align the guides."]
const torn = ["Torn edge", "7", "Clear the slot."]

const queue = p("When a Kite delivery stalls, read the attempt count.")
const stop = p("At 3 or more attempts, stop and call dispatch.")
const checks = [
  p("Below 3 attempts, run these checks."),
  bullet("Check the street number against the order."),
  bullet("Confirm the pickup window with the shop."),
  bullet("Check the route for road closures."),
]

const report = p("Send Lark support only these three fields. Leave out the rest of the booking.")
const fields = ["Booking ID: ___", "Time: ___", "Exact error: ___"]

export const recoveryPaths: Comparison[] = [
  {
    id: "rp-birch-hall-preview",
    title: "Preparing the Birch Hall seating plan",
    question: "The map shows six rows. Which setting should you correct?",
    A: [draft, room, rows, aisle, gap, stage, facing],
    B: [draft, room, aisle, stage, rows, gap, facing],
  },
  {
    id: "rp-minnow-feed-light",
    title: "Testing a Minnow label roll",
    question: "What should you do if the light stays amber after Feed?",
    A: [roll, feed, sample, align, h("Troubleshooting"), remedy],
    B: [roll, group(feed, h("Troubleshooting"), remedy), sample, align],
  },
  {
    id: "rp-bramble-clipped-logo",
    title: "Fixing a Bramble pass",
    question: "How do you fix “Logo clipped”?",
    A: [log, table(columns, [faint, blank, skew, date, torn, logo])],
    B: [log, table(columns, [blank, date, faint, logo, skew, torn])],
  },
  {
    id: "rp-kite-third-attempt",
    title: "Handling a stalled Kite delivery",
    question: "What should you do first when Kite shows 3 attempts?",
    A: [queue, stop, ...checks],
    B: [queue, ...checks, stop],
  },
  {
    id: "rp-lark-booking-report",
    title: "Reporting a Lark booking error",
    question: "Which booking details should you send to Lark support?",
    A: [report, ...fields.map(field => block("list-item", { checked: false }, field))],
    B: [report, code(fields.join("\n"))],
  },
]

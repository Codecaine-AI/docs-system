import { type Comparison, bullet, group, h, p } from "../case"

const reserve = p("Call the boathouse by noon the day before your trip.")
const collect = p("Show your booking slip at the west window to collect your paddles.")
const returns = [
  group(bullet("Return the paddles before 6 pm."),
    bullet("While the window is open, hand them to the clerk."),
    bullet("After the window closes, put them in the blue rack by the gate.")),
]
const damage = p("Write the paddle number and a description of the damage in the dock log.")

const tag = bullet("The grower labels each pot with the variety.")
const count = bullet("The steward counts the pots on each tray.")
const pack = bullet("The grower wraps each pot in paper.")
const record = bullet("The steward records the tray number on the collection slip.")
const load = bullet("The grower loads the trays into the van.")
const file = bullet("The steward files the signed slip in the green binder.")

const measure = [h("Measure the Shelf"), p("Measure the front edge in whole centimeters.")]
const rule = [h("Allow for the Ends"), p("Add 4 cm to the shelf length for each end of the trim.")]
const example = [h("Example"), p("For an 80 cm shelf, cut 88 cm of trim (80 + 4 + 4).")]
const fit = [h("Fit the Trim"), p("Center the strip on the front edge. Fold the spare trim around both ends.")]

const mark = [h("Mark the Plot"), p("Set a stake at each corner of the meadow plot.")]
const survey = [h("Count Flowers"), p("Walk one transect through the plot. Count open flowers within 30 cm of the line.")]
const definition = p("A transect is a straight line between two opposite corner stakes.")
const log = [h("Record the Count"), p("Write the plot number and flower count on the field card.")]

const routes = [
  h("Loose Pages"), p("Place the pages in a paper folder. Write the donor’s name on the flap."),
  h("Bound Volumes"), p("Wrap each volume in tissue. Tie a cotton tape around the cover."),
  h("Rolled Maps"), p("Leave each map rolled. Place it in a wide tube with a red cap."),
  h("Delivery"), p("Bring all packages to the archive desk on Thursday morning."),
]

export const navigation: Comparison[] = [
  {
    id: "boathouse-paddles",
    title: "Willow Bend paddle hire",
    question: "Where do you leave the paddles if the window has closed?",
    A: [
      h("Book a Set"), reserve,
      h("Pick Up the Paddles"), collect,
      h("Return the Paddles"), ...returns,
      h("Report Damage"), damage,
    ],
    B: [
      h("Reservations"), reserve,
      h("Pickup"), collect,
      h("Returns"), ...returns,
      h("Damage Reports"), damage,
    ],
  },
  {
    id: "nursery-tray-collection",
    title: "Briar Hill nursery collections",
    question: "What does the steward write on the collection slip, and where does the signed slip go?",
    A: [
      h("Check the Order"), tag, count,
      h("Pack the Order"), pack, record,
      h("Dispatch the Order"), load, file,
    ],
    B: [
      h("Grower"), tag, pack, load,
      h("Steward"), count, record, file,
    ],
  },
  {
    id: "shelf-trim-length",
    title: "Alder workshop shelf trim",
    question: "How much trim do you cut for an 80 cm shelf?",
    A: [...measure, ...example, ...rule, ...fit],
    B: [...measure, ...rule, ...example, ...fit],
  },
  {
    id: "meadow-flower-count",
    title: "Fern Hollow flower survey",
    question: "Which stakes form the ends of the transect?",
    A: [...mark, ...survey, ...log, h("Glossary"), definition],
    B: [...mark, ...survey, definition, ...log],
  },
  {
    id: "archive-map-packing",
    title: "Stonebridge archive donations",
    question: "What container should you use for a rolled map?",
    A: [p("Choose the packing instructions for loose pages, bound volumes or rolled maps. Then follow the delivery instructions."), ...routes],
    B: routes,
  },
]

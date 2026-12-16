import { type Comparison, type Fragment, h, jump, p, section } from "../case"

const stages = [
  ["register", "Register the team", "Open Teams and choose New team. Enter the club name and the team color.",
    "Add a contact number for the team captain. Choose Save and copy the team number."],
  ["runners", "Add the runners", "Open Roster and enter the team number. Enter each runner’s name in relay order.",
    "Add a reserve in the last row. Leave the leg number blank for the reserve."],
  ["bibs", "Print the bibs", "Choose Print and select Relay. Load the blue sheets in the upper tray.",
    "Print one bib per runner. Print a blank bib for the reserve and write the team number on the back."],
  ["collect", "Collect the batons", "Take the signed roster to the green tent. Show the team number at the desk.",
    "Collect one baton for the team. Pass it to the first runner before warmup."],
]
function relay(split: boolean) {
  const lead = [section("start", "Enter a Relay Team"), p("Complete these four stages before the race.")]
  const index = split ? stages.map(([id, title]) => jump(title, id)) : []
  return [...lead, ...index, ...stages.flatMap(([id, title, first, last]) => [
    section(id, title, split), p(first), p(last), ...(split ? [jump("Back to registration", "start")] : []),
  ])]
}

const proof = p("Before printing, the proof must show a green check from both the editor and the artist.")
const print = [
  section("print", "Print the Cover"), p("Use the proof for this issue of the magazine."),
]
const finish = [p("Select Cover, choose the heavy paper tray and press Print.")]

const pickup = [
  ["branches", "Choose a branch", "Select the branch where you want to collect the pieces. Each branch has its own shelves."],
  ["receipt", "Find your receipt", "The top line shows the batch number. The second line shows the number of pieces in that batch."],
  ["timing", "Check the pickup date", "Wait until the date on the receipt. Pieces cool on the rack overnight."],
  ["shelves", "Find the shelf", "Match the first letter of the batch number to the shelf. Check the number on the tray before you lift it."],
  ["packing", "Pack the pieces", "Wrap each piece in a separate sheet of paper. Put the heaviest piece on the bottom of the box."],
  ["returns", "Return the tray", "Put the empty tray under the counter. Give the receipt to a staff member."],
  ["missing", "Report a missing piece", "If a piece is missing, leave the tray on the shelf. Take the receipt to the glazing desk."],
  ["damaged", "Report damage", "Leave damaged pieces in the tray. Show the tray to the shift lead before you leave."],
]
function ceramics(index: boolean) {
  return [
    h("Collect Your Pottery"), ...(index ? pickup.map(([id, label]) => jump(label, id)) : []),
    ...pickup.flatMap(([id, title, rule]) => [section(id, title), p(rule)]),
  ]
}

function labels(exact: boolean) {
  return [
    section("task", "Print a Sheet of Labels"),
    h("1. Choose the contacts"), p("Open Contacts. Choose the group for this mailing and select all addresses with a postal code."),
    h("2. Load the paper"), p("Load the labels face down. Set the guides against the long edges of the sheet."),
    h("3. Check the template"), p("Select the address template. Check that the preview shows three columns of labels."),
    h("4. Set the margins"), p("Open the margin settings. Save both values, then return here."),
    jump("Open margin settings", "margins"),
    section("test", "5. Check the alignment"), p("Print a test on plain paper. Hold it behind a sheet of labels and check the top left address."),
    h("6. Print the sheet"), p("Select the label tray and press Print."),
    section("margins", "Margin Settings", true), p("Set the top margin to 12 mm and the left margin to 7 mm. Select Save."),
    jump("Return to label printing", exact ? "test" : "task"),
  ]
}

function seed(enclosed: boolean): Fragment[] {
  const sizes = jump("Envelope sizes", "sizes")
  const marks = jump("Seed symbols", "symbols")
  return [
    section("exchange", "Prepare a Seed Packet"),
    h("1. Choose the envelope"), p("Choose a size that fits the seed variety."), ...(enclosed ? [sizes] : []),
    section("label", "2. Label the packet"), p("Write the variety and harvest year. Add the symbol for the planting season."),
    ...(enclosed ? [marks] : []),
    h("3. Fill the packet"), p("Count 12 seeds into the envelope. Fold the flap and press the seal closed."),
    ...(enclosed ? [] : [h("References"), sizes, marks]),
    section("sizes", "Envelope Sizes", true), p("Use small for lettuce, medium for spinach and large for peas."),
    jump("Return to the packet", "exchange"),
    section("symbols", "Seed Symbols", true), p("Use a circle for spring, a star for summer and a triangle for autumn."),
    jump("Return to the label", "label"),
  ]
}

export const guideRoutes: Comparison[] = [
  {
    id: "gr-relay", title: "Relay entries",
    question: "What do you write on the reserve runner’s bib, and where do you collect the baton?",
    A: relay(true), B: relay(false),
  },
  {
    id: "gr-proof", title: "Magazine cover",
    question: "The editor approved the proof. What else must you see before printing?",
    A: [...print, proof, ...finish],
    B: [...print, jump("Check the printing requirements", "checks"), ...finish,
      section("checks", "Printing Requirements", true), proof, jump("Return to the cover", "print")],
  },
  {
    id: "gr-pottery", title: "Pottery collection",
    question: "One piece is missing. Where do you leave the tray, and where do you take the receipt?",
    A: ceramics(false), B: ceramics(true),
  },
  {
    id: "gr-labels", title: "Mailing labels",
    question: "Open the margin settings in each version. What left margin do you save, and what do you print first when you return?",
    A: labels(true), B: labels(false),
  },
  {
    id: "gr-seeds", title: "Seed exchange",
    question: "Which envelope and symbol do you use for spring peas? How many seeds go inside?",
    A: seed(false), B: seed(true),
  },
]

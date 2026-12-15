import { type Comparison, h, p } from "../case"

const checkIn = h("Check In for the Print Fair")
const launch = h("Bow Seat Duties")
const binding = h("Inspect the Binding")
const pass = p("Only residents can renew online. Visitors must renew at the desk.")
const renewal = p("Renew a swim pass online up to seven days before it expires.")
const delivery = p("Open Drop Schedule. Select the first and last dates to skip. Choose Save.")

export const instructionContext: Comparison[] = [
  {
    id: "ic-print-fair-entrances",
    title: "Print Fair",
    question: "Which door do you use if you booked a booth?",
    A: [checkIn, p("Use the north door if you booked a table. Use the south door if you booked a booth.")],
    B: [checkIn, p("If you booked a table, use the north door. If you booked a booth, use the south door.")],
  },
  {
    id: "ic-rowing-bow-duties",
    title: "Rowing Practice",
    question: "You row in the bow seat. What must you check before the boat leaves the dock?",
    A: [launch, p("You must count the oars before boarding. You must check the foot straps before the boat leaves the dock.")],
    B: [launch, p("Bow must count the oars before boarding. Bow must check the foot straps before the boat leaves the dock.")],
  },
  {
    id: "ic-bookbinding-signature",
    title: "Book Repair",
    question: "What counts as one signature, and what do you check along its fold?",
    A: [binding, p("Find the first signature. A signature is a group of sheets folded together. Check its fold for torn stitches.")],
    B: [binding, p("Find the first signature. (A signature is a group of sheets folded together.) Check its fold for torn stitches.")],
  },
  {
    id: "ic-visitor-swim-pass",
    title: "Pool Membership",
    question: "Your visitor swim pass expires in three days. Where can you renew it?",
    A: [pass, renewal],
    B: [renewal, pass],
  },
  {
    id: "ic-pause-bread-delivery",
    title: "Bakery Subscriptions",
    question: "You want to skip bread deliveries during a trip. Which screen do you open and which dates do you select?",
    A: [h("Pause Bread Deliveries"), delivery],
    B: [h("Drop Schedule"), delivery],
  },
]

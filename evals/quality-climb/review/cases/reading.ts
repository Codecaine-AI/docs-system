import { type Comparison, block, bullet, group, p, table } from "../case"

const trips = [6, 9, 12, 32, 17, 21, 24, 26].map((y, i) => ({ id: `Trip ${i + 1}`, x: i + 1, y }))
const courier = {
  chartType: "scatter",
  title: "Time and distance for eight rides",
  focal: "Trip 4",
  x: { label: "Distance", unit: "km" },
  y: { label: "Ride time", unit: "min" },
}

export const reading: Comparison[] = [
  {
    id: "courier-longest-ride",
    title: "Bike courier log",
    question: "How far did the courier ride on the trip that took the most time, and how long did it take?",
    A: [
      block("chart", {
        ...courier,
        summary: "The highlighted ride took the most time.",
        data: { points: trips.map(point => point.id === courier.focal ? { ...point, label: "4 km, 32 min" } : point) },
      }),
    ],
    B: [
      block("chart", {
        ...courier,
        summary: "The highlighted 4 km ride took the most time at 32 min.",
        data: { points: trips },
      }),
    ],
  },
  {
    id: "theater-box-office",
    title: "Box office permissions",
    question: "Which role can move a seat booking but cannot issue a refund?",
    A: [
      p("Each role has a different set of permissions."),
      group(bullet("Usher"), bullet("Check tickets")),
      group(bullet("Clerk"), bullet("Check tickets"), bullet("Move bookings")),
      group(bullet("Manager"), bullet("Check tickets"), bullet("Move bookings"), bullet("Issue refunds")),
    ],
    B: [
      p("Each role has a different set of permissions."),
      table(["Role", "Check tickets", "Move bookings", "Issue refunds"], [
        ["Usher", "Yes", "No", "No"],
        ["Clerk", "Yes", "Yes", "No"],
        ["Manager", "Yes", "Yes", "Yes"],
      ]),
    ],
  },
  {
    id: "kiln-inspection",
    title: "Pottery inspection",
    question: "How many bowls failed inspection, and how many of those had cracks?",
    A: [
      p("The potter checked each piece for cracks and uneven glaze."),
      bullet("5 mugs failed inspection."),
      bullet("3 mugs had cracks and 2 had uneven glaze."),
      bullet("7 bowls failed inspection."),
      bullet("2 bowls had cracks and 5 had uneven glaze."),
    ],
    B: [
      p("The potter checked each piece for cracks and uneven glaze."),
      group(bullet("5 mugs failed inspection."), bullet("3 mugs had cracks."), bullet("2 mugs had uneven glaze.")),
      group(bullet("7 bowls failed inspection."), bullet("2 bowls had cracks."), bullet("5 bowls had uneven glaze.")),
    ],
  },
  {
    id: "camp-tent-packs",
    title: "Packed tents",
    question: "What are the packed length and weight of the Ridge tent, including units?",
    A: [
      table(["Tent", "Length (cm)", "Weight (kg)"], [
        ["Brook", "42", "1.8"],
        ["Dune", "56", "3.2"],
        ["Ridge", "48", "2.4"],
        ["Vale", "51", "2.7"],
      ]),
    ],
    B: [
      table(["Tent", "Length", "Weight"], [
        ["Brook", "42 cm", "1.8 kg"],
        ["Dune", "56 cm", "3.2 kg"],
        ["Ridge", "48 cm", "2.4 kg"],
        ["Vale", "51 cm", "2.7 kg"],
      ]),
    ],
  },
  {
    id: "observatory-tour",
    title: "Observatory tours",
    question: "Who takes over after the host gives out passes, and what do they do first?",
    A: [
      block("process-outline", {
        steps: [{
          text: "Evening tour",
          steps: [
            { text: "Host", steps: [{ text: "Check the guest list." }, { text: "Give out passes." }] },
            { text: "Guide", steps: [{ text: "Dim the lights." }, { text: "Lead guests to the telescope." }] },
          ],
        }],
      }),
    ],
    B: [
      block("process-outline", {
        steps: [{
          text: "Evening tour",
          steps: [
            { text: "The host checks the guest list." },
            { text: "The host gives out passes." },
            { text: "The guide dims the lights." },
            { text: "The guide leads guests to the telescope." },
          ],
        }],
      }),
    ],
  },
]

import { type Comparison, type Fragment, bullet, h, p, table } from "../case"

const studios = [
  { name: "Alder", seats: "8", piano: true, mirror: false, stepFree: true },
  { name: "Birch", seats: "14", piano: false, mirror: true, stepFree: true },
  { name: "Cedar", seats: "20", piano: true, mirror: false, stepFree: false },
  { name: "Hazel", seats: "12", piano: true, mirror: true, stepFree: true },
  { name: "Maple", seats: "16", piano: false, mirror: true, stepFree: true },
  { name: "Rowan", seats: "10", piano: true, mirror: true, stepFree: false },
]
const features = [["Piano", "piano"], ["Mirror", "mirror"], ["Step-free", "stepFree"]] as const
const mark = (has: boolean) => has ? "Yes" : "No"

const crews = [
  ["Anchor", "4"],
  ["Buoy", "6"],
  ["Crane", "2"],
  ["Dredge", "5"],
  ["Ferry", "3"],
  ["Mooring", "6"],
  ["Pilot", "2"],
]
const radioRules = [bullet("Say your crew name before each message."), bullet("Switch to channel 1 in an emergency.")]

const loanColumns = ["Item", "Loan period"]
const pointer = " (see Exceptions)"
const loans = [
  { item: "Enlarger lens", period: "3 days" },
  { item: "Film tank", period: "7 days" },
  { item: "Light meter", period: "7 days", exception: "2 days from 3 March to 28 April. The spring course needs every meter on Saturdays." },
  { item: "Tripod", period: "14 days", exception: "7 days if another member is on its waiting list when you collect it." },
]

const ranges = table(["Reading", "Normal range"], [
  ["Soil moisture (%)", "40 to 60"],
  ["Air temperature (°C)", "18 to 26"],
  ["Tank level (cm)", "30 to 80"],
])
const responses = [
  ["If soil moisture is below its range", "run the drip line for 10 minutes"],
  ["If air temperature is above its range", "open the roof vents"],
  ["If the tank level is below its range", "close the drip valve and refill the tank"],
]
type Spans = NonNullable<Fragment["spans"]>
const rich = (...spans: Spans) => ({ ...bullet(""), spans })
const bold = (insert: string): Spans[number] => ({ insert, attributes: { bold: true } })

const terms = [
  ["Free storage", "5 days", "3 days"],
  ["Storage fee", "$2 per day", "$4 per day"],
  ["Ready notice", "Phone call", "Text message"],
]
const storage = (before: string, after: string) => [
  p("New storage terms start on 1 June. A ticket keeps the terms for the date it was opened."),
  table(["Term", before, after], terms),
  h("Example"),
  p("Ticket 418 was opened on 28 May. Its repair finishes on 4 June."),
  bullet("The ticket was opened before 1 June, so the old terms apply."),
  bullet("Free storage covers 5 days, from 5 to 9 June."),
  bullet("From 10 June, storage costs $2 per day."),
]

export const tableActions: Comparison[] = [
  {
    id: "ta-studios",
    title: "Rehearsal studios",
    question: "Which studio seats at least 12 people and has a piano, a mirror and step-free access?",
    A: [
      table(["Studio", "Seats"], studios.map(({ name, seats }) => [name, seats])),
      ...features.map(([label, key]) =>
        bullet(studios.filter(studio => studio[key]).map(({ name }) => name).join(", ") +
          (key === "stepFree" ? " have step-free access." : " have a " + label.toLowerCase() + "."))),
    ],
    B: [table(
      ["Studio", "Seats", ...features.map(([label]) => label)],
      studios.map(studio => [studio.name, studio.seats, ...features.map(([, key]) => mark(studio[key]))]),
    )],
  },
  {
    id: "ta-radio",
    title: "Harbor radio channels",
    question: "Your radio is set to channel 6. Which crews will you hear?",
    A: [table(["Crew", "Channel"], crews), ...radioRules],
    B: [table(["Channel", "Crew"], crews.map(([crew, channel]) => [channel, crew])), ...radioRules],
  },
  {
    id: "ta-darkroom",
    title: "Darkroom equipment loans",
    question: "You collect a light meter on 10 March. How many days can you keep it?",
    A: [
      table(loanColumns, loans.map(({ item, period, exception }) => [item, period + (exception ? pointer : "")])),
      h("Exceptions"),
      ...loans.flatMap(({ item, exception }) => exception ? [bullet("Keep the " + item.toLowerCase() + " for " + exception)] : []),
    ],
    B: [table(loanColumns, loans.map(({ item, period, exception }) =>
      [item, period + (exception ? ". " + exception : "")]))],
  },
  {
    id: "ta-greenhouse",
    title: "Greenhouse readings",
    question: "The tank level reads 24 cm. What do you do?",
    A: [ranges, ...responses.map(([condition, action]) => rich({ insert: condition + ", " }, bold(action), { insert: "." }))],
    B: [ranges, ...responses.map(([condition, action]) => rich(bold(condition), { insert: ", " + action + "." }))],
  },
  {
    id: "ta-bike-storage",
    title: "Bike repair storage",
    question: "A ticket was opened on 30 May and the bike was ready on 2 June. How does the shop tell the owner?",
    A: storage("Opened by 31 May", "Opened from 1 June"),
    B: storage("Before", "After"),
  },
]

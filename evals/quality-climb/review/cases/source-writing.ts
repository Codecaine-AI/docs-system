import { type Comparison, type Fragment, block, bullet, group, h, p } from "../case"

type Part = string | { code: string }

// Inline code needs rich text, so these fragments carry spans over an empty base.
const rich = (base: Fragment, ...parts: Part[]): Fragment => ({
  ...base,
  spans: parts.map((part) => (typeof part === "string" ? { insert: part } : { insert: part.code, attributes: { code: true } })),
})
const lit = (code: string): Part => ({ code })
const step = (text: string) => block("list-item", { ordered: true }, text)

const sample = [
  "A complete sample has three bottles from one tap.",
  "Fill all three bottles within 10 minutes.",
  "Measure the time from the first bottle to the last.",
  "Fill each bottle to the shoulder line and label it with the tap and fill time.",
] as const

const taxiReach = "rostered night staff whose shift ends between 00:30 and 05:00"
const taxiPay = "a taxi fare home of up to $25 per shift"
const taxiRest = p("Day staff who work late are not covered. They use the standard travel form. Send the receipt within 7 days.")

const dive: [string, string][] = [
  ["Skipper", "Anchor the boat and stop the engine."],
  ["Skipper", "Raise the dive flag."],
  ["Divemaster", "Count the divers and write the count on the slate."],
  ["Divemaster", "Check the air of each diver."],
  ["Divemaster", "Send the divers into the water in pairs."],
  ["Skipper", "Start the 40-minute timer."],
]

const notice = "Cancel at least 24 hours before the session starts to keep your credit."
const kept = "A session booked before 1 March keeps the 12-hour notice."
const cancel = p("To cancel, open My Sessions, select the session and choose Cancel.")

const example = ["NF", "16", "B", "0231"]
const [collection, gauge, vault, reel] = example.map(lit)
const label = rich(p(""), "Each can label has four parts, as in ", lit(example.join("-")), ".")

export const sourceWriting: Comparison[] = [
  {
    id: "sw-water-sample",
    title: "Water Samples",
    question: "You filled three bottles at the kitchen tap at 9:00, 9:04 and 9:15. Each is full to the shoulder line and has a label with the tap and time. Can the lab accept this as a complete sample?",
    A: [
      h("Complete Sample"),
      p(sample[0]),
      group(bullet(sample[1]), bullet(sample[2])),
      bullet(sample[3]),
    ],
    B: [h("Complete Sample"), p(sample.join(" "))],
  },
  {
    id: "sw-night-taxi",
    title: "Late Shift Travel",
    question: "You are rostered on the day shift. Last night you stayed late and finished at 00:45. How do you get your taxi fare back?",
    A: [h("Night Taxi Exception"), p(`This exception covers ${taxiReach}. It pays ${taxiPay}.`), taxiRest],
    B: [h("Night Taxi Exception"), p(`This exception pays ${taxiPay}. It covers ${taxiReach}.`), taxiRest],
  },
  {
    id: "sw-dive-boat",
    title: "Dive Boat",
    question: "You are the skipper today. Which steps are yours?",
    A: [h("Start a Dive"), ...dive.map(([actor, action]) => step(`${actor}, ${action[0].toLowerCase()}${action.slice(1)}`))],
    B: [h("Start a Dive"), ...dive.map(([actor, action], index) => step(actor === dive[index - 1]?.[0] ? action : `${actor}, ${action[0].toLowerCase()}${action.slice(1)}`))],
  },
  {
    id: "sw-darkroom-notice",
    title: "Darkroom Sessions",
    question: "You booked a session on 20 February for 10 March. You cancel 15 hours before it starts. Do you keep your credit?",
    A: [h("Cancel a Session"), p(`${notice} The notice changed from 12 hours to 24 hours on 1 March. ${kept}`), cancel],
    B: [
      h("Cancel a Session"),
      p(notice),
      group(block("callout", { tone: "info", title: "Changed on 1 March" }), bullet("The notice changed from 12 hours to 24 hours."), bullet(kept)),
      cancel,
    ],
  },
  {
    id: "sw-film-can",
    title: "Film Archive",
    question: "A can has the label DR-35-A-1140. Which vault holds it, and what is the film gauge?",
    A: [
      h("Read a Can Label"),
      label,
      rich(p(""), collection, " is the collection code, ", gauge, " is the film gauge in millimeters, ", vault, " is the vault and ", reel, " is the reel number."),
    ],
    B: [
      h("Read a Can Label"),
      label,
      rich(bullet(""), collection, " is the collection code."),
      rich(bullet(""), gauge, " is the film gauge in millimeters."),
      rich(bullet(""), vault, " is the vault."),
      rich(bullet(""), reel, " is the reel number."),
    ],
  },
]

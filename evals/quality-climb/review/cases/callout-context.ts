import { type Comparison, block, bullet, group, h, p } from "../case"

const step = (text: string) => block("list-item", { ordered: true }, text)
const callout = (tone: string, title: string) => block("callout", { tone, title })

const members = p("Members of the Cedar Lane tool library can borrow up to three tools at a time. The library lists sanders as power tools.")
const saturday = callout("info", "Power tools go out on Saturdays only")
const bay = bullet("Collect power tools at the loading bay from 9 am to 1 pm.")
const card = bullet("Bring your member card and a photo ID.")
const due = bullet("Return power tools by 6 pm on Wednesday.")
const fee = bullet("Each late day costs $4 per power tool.")
const handTools = p("Hand tools go out on any open day. Ask at the front counter.")

const monthly = p("Clean the Tarn 40 aquarium filter once a month. The job takes about 20 minutes.")
const stage = h("Rinse the Media Trays")
const rings = group(
  callout("warning", "Rinse the ceramic rings in tank water"),
  bullet("The ceramic rings sit in the top tray."),
  bullet("Tap water kills the helpful bacteria on the rings."),
)
const unplug = step("Unplug the filter.")
const valves = step("Close both hose valves.")
const sink = step("Carry the canister to a sink.")
const trays = step("Lift out the three media trays.")
const rinse = step("Rinse the two lower trays under the cold tap. Rinse the top tray separately.")
const refit = step("Refit the trays and open both valves.")
const flow = p("Plug the filter in. Water must flow from the outlet within one minute.")

const dusk = p("The Linden Court film night starts at dusk on the east lawn. Two volunteers can set up in about 40 minutes.")
const dew = callout("risk", "Dew can damage the projector late in the evening")
const canopy = bullet("Keep the projector under the blue canopy.")
const packed = bullet("Pack the projector into its case by 10:30 pm.")
const store = p("Return the screen and both speakers to the caretaker's store by noon the next day.")

const club = p("The Tansy Hill walking club meets for the ridge walk on 14 June. Twenty-six members have signed up.")
const coach = callout("decision", "We booked a coach in place of car shares")
const departure = bullet("The coach leaves Mill Street at 7:30 am.")
const fare = bullet("A seat costs $9, paid to the driver.")
const lunch = p("Bring a packed lunch. The route has no shop before the finish at Cobb Farm, about 3 pm.")

const search = p("After you fit the batteries, the Sorrel weather station searches for the indoor display. The search takes up to two minutes.")
const live = callout("success", "A steady green light means the link is live")
const temperature = bullet("The display shows the outdoor temperature within one minute.")
const wind = bullet("Wind speed appears after the cups turn for 30 seconds.")
const amber = p("A flashing amber light means the search failed. Move the station within 30 m of the display and press Link again.")

export const calloutContext: Comparison[] = [
  {
    id: "cc-tool-loan-returns",
    title: "Tool Library Loans",
    question: "You borrowed a sander on Saturday. When must you return it, and what does each late day cost?",
    A: [members, group(saturday, bay, card, due, fee), handTools],
    B: [members, group(saturday, bay, card), due, fee, handTools],
  },
  {
    id: "cc-filter-tray-rinse",
    title: "Canister Filter Cleaning",
    question: "You are about to rinse the top tray. What must you rinse it in?",
    A: [monthly, stage, rings, unplug, valves, sink, trays, rinse, refit, flow],
    B: [monthly, stage, unplug, valves, sink, trays, group(rinse, rings), refit, flow],
  },
  {
    id: "cc-lawn-film-projector",
    title: "Lawn Film Night",
    question: "Where must the projector stay during the film, and by when must it be in its case?",
    A: [dusk, group(dew, canopy, packed), store],
    B: [dusk, dew, canopy, packed, store],
  },
  {
    id: "cc-ridge-walk-travel",
    title: "Ridge Walk Transport",
    question: "When does the transport to the ridge walk leave, and what does a seat cost?",
    A: [club, coach, departure, fare, lunch],
    B: [club, group(coach, departure, fare), lunch],
  },
  {
    id: "cc-weather-station-link",
    title: "Weather Station Link",
    question: "The light is steady green. When do the outdoor temperature and the wind speed appear?",
    A: [search, group(live, temperature, wind), amber],
    B: [search, live, temperature, wind, amber],
  },
]

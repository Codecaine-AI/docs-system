import { type Comparison, block, bullet, group } from "../case"

const callout = (tone: string, first: string, second: string) => (title: string) =>
  group(block("callout", { tone, title }), bullet(first), bullet(second))

const pickup = callout("info",
  "The orchard opens the packing shed at 9 am.",
  "Collect your fruit by noon, when the shed closes.")
const locker = callout("warning",
  "Each locker has two hooks.",
  "Take any bags without a hook to the coat room.")
const clay = callout("risk",
  "Uneven shrinkage can lift the corners.",
  "Cover thin edges so they dry at the same rate as the center.")
const audition = callout("success",
  "Your name is on the cast list for the spring play.",
  "The stage door opens for script pickup an hour before rehearsal.")
const venue = callout("decision",
  "We booked the hall for 80 guests.",
  "The garden has 60 chairs and the hall has 100.")

export const tones: Comparison[] = [
  {
    id: "tones-orchard-pickup",
    title: "Orchard fruit orders",
    question: "Can you collect your fruit at 12:30 pm?",
    A: [pickup("Fruit pickup at the orchard")],
    B: [pickup("Fruit pickup from 9 am to noon")],
  },
  {
    id: "tones-bag-storage",
    title: "Pool lockers",
    question: "You have three bags and one locker. Where does the third bag go?",
    A: [locker("Two bags maximum per locker")],
    B: [locker("Hang one bag on each hook")],
  },
  {
    id: "tones-clay-tile",
    title: "Drying a clay tile",
    question: "How can you keep the tile flat as it dries?",
    A: [clay("When the edges dry before the center")],
    B: [clay("The tile can warp")],
  },
  {
    id: "tones-spring-play",
    title: "Spring play auditions",
    question: "Where and when can you first collect your script?",
    A: [audition("Get your copy of the script")],
    B: [audition("You have a part in the spring play")],
  },
  {
    id: "tones-recital",
    title: "Piano recital",
    question: "Where will the recital take place, and how many seats will be spare?",
    A: [venue("We chose the hall for the recital")],
    B: [venue("Only the hall has enough seats")],
  },
]

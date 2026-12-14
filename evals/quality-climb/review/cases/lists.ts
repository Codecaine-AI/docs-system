import { type Comparison, block, bullet, group, h } from "../case"

const step = (text: string) => block("list-item", { ordered: true }, text)
const pending = (text: string) => block("list-item", { checked: false }, text)
const done = (text: string) => block("list-item", { checked: true }, text)

const kit = ["Pack a tripod.", "Pack two lenses.", "Pack three batteries.", "Pack a rain cover."]
const parcel = ["Wrap the vase.", "Place it in the box.", "Fill the gaps with paper.", "Seal the box."]
const tea = ["Add the leaves.", "Pour in hot water.", "Steep for four minutes.", "Strain the tea."]
const signals = [
  ["Connect the speaker.", "The light turns blue."],
  ["Start the test.", "Two tones sound."],
  ["End the test.", "The light turns green."],
] as const
const completed = [done("Set up the tables."), done("Hang the banner.")]
const remaining = [pending("Lay out the books."), pending("Post the prices.")]

export const lists: Comparison[] = [
  {
    id: "camera-kit",
    title: "Camera bag",
    question: "How many lenses and batteries go in the bag?",
    A: kit.map(bullet),
    B: kit.map(pending),
  },
  {
    id: "vase-shipment",
    title: "Shipping a vase",
    question: "What comes immediately before sealing the box?",
    A: parcel.map(pending),
    B: parcel.map(step),
  },
  {
    id: "tea-brew",
    title: "Brewing tea",
    question: "What comes immediately after pouring in the water?",
    A: tea.map(step),
    B: tea.map(bullet),
  },
  {
    id: "speaker-test",
    title: "Speaker test",
    question: "What sound marks the start of the test?",
    A: signals.map(([action, result]) => group(step(action), bullet(result))),
    B: signals.map(([action, result]) => step(action + " " + result)),
  },
  {
    id: "book-stall",
    title: "Book stall setup",
    question: "Which two tasks still need work?",
    A: [...completed, ...remaining],
    B: [h("Completed"), ...completed, h("Remaining"), ...remaining],
  },
]

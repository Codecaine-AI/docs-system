import { tokens } from "@codecaine-ai/design-system"
import { type Comparison, block, code, p } from "../case"

const { surface, text, fill, link, accent, border } = tokens.light.color
const { font, radius } = tokens.base

// Give each fictional screenshot its own opaque background in either reader theme.
function frame(width: number, height: number, content: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
    <rect width="100%" height="100%" fill="${surface.panel}"/>
    <g font-family="${font.family.sans}" font-size="${font.size["ui-lg"]}" fill="${text.ink}">${content}</g>
  </svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

const src = (name: string) => `./assets/images/${name}.svg`
const image = (name: string, alt: string, asset: string) =>
  block("image", { src: src(name), alt }, undefined, asset)

type Panel = { name: string, alt: string, asset: string, heading?: string, caption?: string }
function grid(columns: 1 | 2, panels: Panel[]) {
  const images = panels.map(({ name, asset, ...labels }) => ({ src: src(name), ...labels }))
  const assets = Object.fromEntries(panels.map(({ name, asset }) => [src(name), asset]))
  return block("image-grid", { columns, images }, undefined, assets)
}

const digest = image("digest", "Delivery options with Weekly selected between Daily and Off.",
  frame(420, 92, `
    <text x="20" y="28" font-weight="bold">Delivery</text>
    <rect x="20" y="42" width="378" height="34" rx="${radius.base}" fill="${surface.page}" stroke="${border.default}"/>
    <rect x="146" y="42" width="126" height="34" fill="${fill.accent}"/>
    <g text-anchor="middle"><text x="83" y="64">Daily</text>
    <text x="209" y="64" fill="${link}" font-weight="bold">Weekly</text><text x="335" y="64">Off</text></g>
  `))
const frequency = p("In Delivery, select Weekly to get one email every Monday.")

const crops = [false, true].map((centered) => ({
  name: centered ? "centered" : "offset",
  heading: centered ? "After" : "Before",
  alt: centered ? "The sailboat fits inside the crop marks." : "The left crop mark cuts through the sail.",
  asset: frame(220, 104, `
    <path d="M0 76H220V104H0Z" fill="${fill.accent}"/>
    <g transform="translate(${centered ? 110 : 62} 0)">
      <path d="M0 20V65H-33Z M5 32V65H28Z" fill="${accent}"/>
      <path d="M-40 69H40L30 81H-30Z" fill="${text.ink}"/>
    </g>
    <path d="M0 0H50V104H0Z M170 0H220V104H170Z" fill="${text.ink}" opacity=".2"/>
    <rect x="50" y="8" width="120" height="88" fill="none" stroke="${text.ink}" stroke-dasharray="4 3"/>
  `),
}))
const crop = p("Drag the photo until the whole boat fits inside the dashed frame.")

const proof = frame(420, 94, `
  <rect x="18" y="16" width="384" height="62" fill="${surface.page}" stroke="${border.default}"/>
  <text x="34" y="52" font-weight="bold">Spring catalog</text>
  <circle cx="270" cy="47" r="6" fill="${accent}"/>
  <text x="286" y="52" fill="${link}">In review</text>
`)
const review = image("catalog", "Spring catalog has the status In review.", proof)
const lock = "Only the editor can change the catalog while it is in review."

const routes = (above: boolean) => grid(2, ["Nonstop", "One transfer"].map((label, i) => ({
  name: i ? "transfer" : "nonstop",
  ...(above ? { heading: label } : { caption: label }),
  alt: i ? "The line changes at Hill." : "One line links Bay and Elm.",
  asset: frame(220, 86, `
    <path d="M30 32H110" stroke="${accent}" stroke-width="4"/>
    <path d="M110 32H190" stroke="${i ? text.ink : accent}" stroke-width="4"/>
    <g fill="${surface.page}" stroke="${text.ink}" stroke-width="2">
      <circle cx="30" cy="32" r="5"/><circle cx="190" cy="32" r="5"/>
      ${i ? '<circle cx="110" cy="32" r="8"/>' : ""}
    </g>
    <g text-anchor="middle"><text x="30" y="64">Bay</text><text x="190" y="64">Elm</text>
    ${i ? '<text x="110" y="64">Hill</text>' : ""}</g>
  `),
})))
const trip = p("Both routes leave Bay at noon and end at Elm.")

const preview = [
  p("Use this pattern for the date on each ticket."),
  code("DD MMM YYYY"),
  image("ticket", "A garden pass with the date 09 May 2028 on the right.", frame(420, 84, `
    <rect x="16" y="12" width="388" height="60" fill="${fill.accent}"/>
    <path d="M242 12V72" stroke="${link}" stroke-dasharray="4 3"/>
    <text x="36" y="47" fill="${link}" font-weight="bold">Garden pass</text>
    <text x="266" y="47">09 May 2028</text>
  `)),
]
const print = p("Print one test ticket. Check that the date stays to the right of the tear line.")

export const media: Comparison[] = [
  {
    id: "digest-control",
    title: "Weekly email",
    question: "Which version makes it easier to find the setting for one email a week?",
    A: [frequency, digest],
    B: [digest, frequency],
  },
  {
    id: "boat-crop",
    title: "Photo crop",
    question: "Which version makes it easier to see how far the boat moved?",
    A: [crop, grid(2, crops)],
    B: [crop, grid(1, crops)],
  },
  {
    id: "catalog-permissions",
    title: "Catalog edits",
    question: "Which version makes it easier to tell who can edit the catalog now?",
    A: [review, block("callout", { tone: "info" }, lock)],
    B: [review, p(lock)],
  },
  {
    id: "train-labels",
    title: "Train routes",
    question: "Which version makes it easier to match each route to its number of transfers?",
    A: [trip, routes(false)],
    B: [trip, routes(true)],
  },
  {
    id: "ticket-proof",
    title: "Ticket printing",
    question: "Which version makes it easier to find what to check after printing?",
    A: [...preview, block("divider", {}), print],
    B: [...preview, print],
  },
]

import { tokens } from "@codecaine-ai/design-system"
import { type Comparison, block, p } from "../case"

const { surface, text, border, blue, category } = tokens.light.color
const { font, radius } = tokens.base
const mint = category[2]
const plum = category[5]

function screen(width: number, height: number, body: string, x = 0, y = 0) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}">
    <rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${surface.panel}"/>
    <g font-family="${font.family.sans}" font-size="${font.size["ui-lg"]}" fill="${text.ink}">${body}</g>
  </svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

type Still = { name: string, alt: string, asset: string, heading?: string, caption?: string }
const src = (name: string) => `./assets/images/em-${name}.svg`
const image = ({ name, alt, asset }: Still) => block("image", { src: src(name), alt }, undefined, asset)
function grid(columns: 2 | 3, stills: Still[]) {
  const images = stills.map(({ name, asset, ...labels }) => ({ src: src(name), ...labels }))
  const assets = Object.fromEntries(stills.map(({ name, asset }) => [src(name), asset]))
  return block("image-grid", { columns, images }, undefined, assets)
}

const bell = `<path d="M-8 5H8L6 1V-3A6 6 0 0 0-6-3V1Z M-2 8Q0 11 2 8"
  fill="none" stroke="${blue.text}" stroke-width="1.8" stroke-linejoin="round"/>`
const inbox = `
  <rect width="118" height="218" fill="${surface.page}"/>
  <rect x="10" y="54" width="98" height="34" rx="${radius.base}" fill="${blue.soft}"/>
  <g font-weight="bold"><text x="20" y="32">Dispatch</text><text x="20" y="76" fill="${blue.text}">Channels</text>
    <text x="138" y="32">Market hall / Channels</text></g>
  <text x="20" y="120">Inbox</text><text x="20" y="164">Archive</text>
  ${["Deliveries", "East gate", "Repairs"].map((label, i) => `
    <g transform="translate(138 ${74 + i * 48})">
      <path d="M0 -24H298" stroke="${border.default}"/>
      <text y="5">${label}</text>
      <g transform="translate(224 0)">${bell}</g>
      <g fill="${text.ink}"><circle cx="268" r="2"/><circle cx="275" r="2"/><circle cx="282" r="2"/></g>
    </g>`).join("")}`
const channel = (crop: boolean) => image({
  name: crop ? "channel" : "dispatch",
  alt: "Market hall, Channels. The bell sits just left of the three dots on the East gate row.",
  asset: crop
    ? screen(324, 156, inbox + `<circle cx="362" cy="122" r="18" stroke="${plum.text}" stroke-width="3" fill="none"/>`, 126, 4)
    : screen(450, 218, inbox),
})
const alerts = p("In Market hall, open Channels. Select the bell for East gate to change its alerts.")

function locker(above: boolean) {
  return grid(3, ["1. Scan pass", "2. Take parcel", "3. Close door"].map((label, i) => ({
    name: "locker-" + i,
    ...(above ? { heading: label } : { caption: label }),
    alt: ["Door 8 is locked.", "Door 8 is open with a parcel inside.", "Door 8 is shut. Pickup is logged."][i],
    asset: screen(132, 132, `
      <rect width="132" height="95" fill="${mint.soft}"/>
      <rect x="36" y="12" width="60" height="72" rx="${radius.base}" fill="${mint.text}"/>
      ${i === 1 ? `
        <path d="M36 12L12 21V91L36 84Z" fill="${blue.solid}"/>
        <rect x="45" y="46" width="42" height="30" fill="${category[4].soft}"/>
        <path d="M66 46V58" stroke="${category[4].text}" stroke-width="7"/>` : `
        <rect x="39" y="15" width="54" height="66" fill="${surface.panel}"/>
        <text x="66" y="42" text-anchor="middle" font-weight="bold" font-size="${font.size.reading}">8</text>
        <path d="M77 60H87" stroke="${mint.text}" stroke-width="4"/>`}
      <text x="66" y="118" text-anchor="middle" font-weight="bold">${["Locked", "Open", "Logged"][i]}</text>`),
  })))
}

const clip = grid(2, [8, 20].map((seconds, i) => ({
  name: "audio-" + seconds,
  heading: i ? "00:20" : "00:08",
  alt: i ? "Only the spoken line remains." : "The editor selects the quiet lead-in.",
  asset: screen(208, 112, `
    <rect width="208" height="80" fill="${blue.soft}"/>
    ${i ? "" : `<rect width="52" height="80" fill="${plum.soft}"/><path d="M52 0V80" stroke="${plum.text}" stroke-width="2"/>`}
    ${Array.from({ length: i ? 24 : 32 }, (_, n) => {
      const amplitude = !i && n < 8 ? 2 : [5, 16, 23, 13, 26, 11, 7, 3][n % 8]
      return `<path d="M${11 + n * 6} ${40 - amplitude}v${2 * amplitude}" stroke="${blue.text}" stroke-width="3"/>`
    }).join("")}
    <path d="M12 89V103L23 96Z" fill="${text.ink}"/>
    <path d="M34 96H194" stroke="${border.default}" stroke-width="4"/>
    <path d="M34 96H${34 + seconds * 6}" stroke="${blue.text}" stroke-width="4"/>`),
})))
const video = p("Video guide · Trim a voice recording")

const planner = image({
  name: "planter",
  alt: "Bed planner with three rows of four seedlings. The total is 12 seedlings.",
  asset: screen(420, 164, `
    <text x="20" y="30" font-weight="bold">Bed planner</text>
    <text x="20" y="72">Rows</text><text x="20" y="112">Per row</text>
    ${[3, 4].map((value, i) => `<g transform="translate(96 ${52 + i * 40})">
      <rect width="94" height="30" rx="${radius.base}" fill="${surface.page}" stroke="${border.default}"/>
      <text x="10" y="20">−</text><text x="42" y="20" font-weight="bold">${value}</text><text x="72" y="20">+</text>
    </g>`).join("")}
    <rect x="214" y="14" width="190" height="136" rx="${radius.base}" fill="${mint.soft}"/>
    ${Array.from({ length: 12 }, (_, i) => `<path transform="translate(${246 + i % 4 * 42} ${40 + Math.floor(i / 4) * 42})"
      d="M0 9Q-14 9-14-5Q0-5 0 9Q0-10 14-10Q14 6 0 9Z" fill="${mint.text}"/>`).join("")}
    <text x="20" y="146" font-weight="bold" fill="${mint.text}">12 seedlings</text>`),
})

function lesson(filtered: boolean): Still {
  return {
    name: filtered ? "open" : "all",
    alt: filtered ? "Open only is on. Clay and Ink remain." : "Open only is off. Clay and Ink have seats. Loom is full.",
    asset: screen(210, 158, `
      <rect width="210" height="46" fill="${plum.soft}"/>
      <text x="14" y="28" font-weight="bold">Open only</text>
      <rect x="152" y="11" width="44" height="24" rx="12" fill="${filtered ? plum.text : text.ink}"/>
      <circle cx="${filtered ? 184 : 164}" cy="23" r="9" fill="${surface.panel}"/>
      ${[["Clay", "2 seats"], ["Loom", "Full"], ["Ink", "1 seat"]].filter(([, seats]) => !filtered || seats !== "Full")
        .map(([name, seats], i) => `<g transform="translate(14 ${69 + i * 36})">
          <text>${name}</text><text x="182" text-anchor="end" fill="${seats === "Full" ? plum.text : mint.text}">${seats}</text>
          <path d="M0 12H182" stroke="${border.default}"/></g>`).join("")}`),
  }
}
const classes = p("The workshop list uses the Open only switch.")

export const embeddedMedia: Comparison[] = [
  {
    id: "em-gate",
    title: "East gate alerts",
    question: "Where do you change East gate alerts in Market hall?",
    A: [alerts, channel(true)],
    B: [alerts, channel(false)],
  },
  {
    id: "em-locker",
    title: "Parcel pickup",
    question: "Which step records the pickup, and what does the screen say?",
    A: [locker(true)],
    B: [locker(false)],
  },
  {
    id: "em-voice",
    title: "Removing silence",
    question: "At which checkpoint has the editor removed the quiet lead-in?",
    A: [video, clip, p("The editor selects the quiet lead-in and cuts it. The recording now starts with speech.")],
    B: [video, clip, p("00:08  The editor selects the quiet lead-in."), p("00:20  The editor cuts it. The recording now starts with speech.")],
  },
  {
    id: "em-seedlings",
    title: "Seedling count",
    question: "What will the diagram and total show after you add one row and leave Per row unchanged?",
    A: [p("Add a row in Bed planner to update the planting diagram and the total seedling count."), planner],
    B: [p("Bed planner updates the planting diagram and the total seedling count when you add a row."), planner],
  },
  {
    id: "em-workshops",
    title: "Workshop availability",
    question: "Which workshops stay visible when you turn on Open only, and why?",
    A: [classes, image(lesson(false)), p("Off = all workshops. On = workshops with seats left.")],
    B: [classes, grid(2, [{ ...lesson(false), heading: "Before · Off" }, { ...lesson(true), heading: "After · On" }])],
  },
]

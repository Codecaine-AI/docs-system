import { tokens } from "@codecaine-ai/design-system"
import { type Comparison, block, p } from "../case"

const { surface, text, border, blue, green, red, category } = tokens.light.color
const { font, radius } = tokens.base
const mint = category[2]
const plum = category[5]
const size = 15

// Every picture is a fictional screen with an opaque background, so it reads in either reader theme.
function screen(width: number, height: number, body: string, x = 0, y = 0) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${x} ${y} ${width} ${height}">
    <rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${surface.panel}"/>
    <g font-family="${font.family.sans}" font-size="${size}" fill="${text.ink}">${body}</g>
  </svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

type Still = { name: string, alt: string, asset: string, heading?: string, caption?: string }
const src = (name: string) => `./assets/images/ia-${name}.svg`
const image = ({ name, alt, asset }: Still) => block("image", { src: src(name), alt }, undefined, asset)
function grid(columns: 2 | 3, stills: Still[]) {
  const images = stills.map(({ name, asset, ...labels }) => ({ src: src(name), ...labels }))
  const assets = Object.fromEntries(stills.map(({ name, asset }) => [src(name), asset]))
  return block("image-grid", { columns, images }, undefined, assets)
}
const step = (label: string) => block("list-item", { ordered: true }, label)

// A switch shows its state by knob side and track fill, not by color alone.
const toggle = (x: number, y: number, on: boolean) => on
  ? `<rect x="${x}" y="${y}" width="34" height="18" rx="9" fill="${blue.solid}"/><circle cx="${x + 25}" cy="${y + 9}" r="6" fill="${surface.page}"/>`
  : `<rect x="${x}" y="${y}" width="34" height="18" rx="9" fill="${surface.page}" stroke="${text.muted}" stroke-width="1.5"/><circle cx="${x + 9}" cy="${y + 9}" r="6" fill="${text.muted}"/>`

const library = `
  <rect width="100" height="262" fill="${surface.page}"/>
  <rect x="8" y="50" width="84" height="30" rx="${radius.base}" fill="${blue.soft}"/>
  <g font-weight="bold"><text x="16" y="30">Hollis</text><text x="16" y="70" fill="${blue.text}">Rooms</text>
    <text x="116" y="30">Library / Rooms</text><text x="116" y="58">Today</text></g>
  <text x="16" y="108">Loans</text><text x="16" y="142">Events</text><text x="16" y="176">Staff</text>
  <text x="180" y="58">Week</text><path d="M116 64H158" stroke="${text.ink}" stroke-width="2"/>
  ${[["Fern", 4, "1 pm"], ["Moss", 6, "3 pm"], ["Reed", 2, "5 pm"], ["Sage", 8, "7 pm"]].map(([room, seats, free], i) => `
    <g transform="translate(116 ${78 + i * 45})">
      <rect width="232" height="40" rx="4" fill="${surface.page}" stroke="${text.faint}"/>
      <text x="10" y="25" font-weight="bold">${room}</text>
      <text x="58" y="25">${seats} seats · ${free}</text>
      <rect x="178" y="7" width="46" height="26" rx="4" fill="none" stroke="${blue.text}" stroke-width="1.5"/>
      <text x="201" y="25" text-anchor="middle" fill="${blue.text}">Book</text>
    </g>`).join("")}`
const rooms = (crop: boolean) => image({
  name: crop ? "room-list" : "rooms-page",
  alt: "Study rooms, each with a Book button. Fern, 4 seats, 1 pm. Moss, 6 seats, 3 pm. Reed, 2 seats, 5 pm. Sage, 8 seats, 7 pm.",
  asset: crop ? screen(248, 190, library, 108, 70) : screen(360, 262, library),
})
const booking = p("On the Rooms page, each card shows a study room, its seats and the time it becomes free.")

const settings = [["Auto lock", true], ["Clock", true], ["Large text", false], ["Weather", true],
  ["Sounds", true], ["Night dim", false], ["Tips", false], ["Wake on tap", true]] as const
const display = (marked: boolean) => image({
  name: marked ? "display-marked" : "display",
  alt: "Display screen with eight switches in two columns. Night dim is third in the right column, below Weather and above Wake on tap. It is off.",
  asset: screen(340, 210, `
    <text x="14" y="30" font-weight="bold">Display</text><path d="M0 44H340" stroke="${border.default}"/>
    ${settings.map(([label, on], i) => {
      const x = 14 + i % 2 * 166
      const y = 76 + Math.floor(i / 2) * 38
      return `<text x="${x}" y="${y}">${label}</text>${toggle(x + 110, y - 14, on)}`
    }).join("")}
    ${marked ? `<rect x="172" y="129" width="160" height="36" rx="6" fill="none" stroke="${plum.text}" stroke-width="3"/>` : ""}`),
})
const dim = p("Night dim lowers the panel brightness after sunset. Change it on the Display screen.")

const life = (percent: number) => `
  <text x="16" y="30" font-weight="bold">Filter life</text>
  <text x="204" y="30" text-anchor="end" font-weight="bold">${percent}%</text>
  <rect x="16" y="42" width="188" height="12" fill="${percent ? mint.text : surface.page}" stroke="${text.muted}"/>`
const dispenser = [
  { label: "1. Care", alt: "Menu with Water, Care and Info. Care is selected.", body: `
    <text x="16" y="26" font-weight="bold">Menu</text>
    ${["Water", "Care", "Info"].map((name, i) => `<g transform="translate(${14 + i * 66} 40)">
      <rect width="60" height="60" rx="4" fill="${i === 1 ? mint.soft : surface.page}"
        stroke="${i === 1 ? mint.text : text.faint}" stroke-width="${i === 1 ? 3 : 1}"/>
      <text x="30" y="35" text-anchor="middle"${i === 1 ? ' font-weight="bold"' : ""}>${name}</text></g>`).join("")}` },
  { label: "2. Flush", alt: "Filter life is 0%. A Flush button is below the empty bar.", body: `${life(0)}
    <rect x="64" y="74" width="92" height="34" rx="4" fill="${blue.solid}"/>
    <text x="110" y="96" text-anchor="middle" font-weight="bold" fill="${blue["on-solid"]}">Flush</text>` },
  { label: "3. Wait", alt: "Flushing, with 1:30 left.", body: `
    <text x="16" y="30" font-weight="bold">Flushing</text>
    <text x="110" y="82" text-anchor="middle" font-weight="bold" font-size="34">1:30</text>
    <text x="110" y="106" text-anchor="middle">left</text>` },
  { label: "4. Swap", alt: "Door open. An arrow points left from the filter. Turn filter left.", body: `
    <text x="16" y="30" font-weight="bold">Door open</text>
    <rect x="104" y="42" width="30" height="42" rx="4" fill="${mint.text}"/>
    <path d="M92 63H58M70 52L58 63L70 74" fill="none" stroke="${text.ink}" stroke-width="3"/>
    <text x="110" y="110" text-anchor="middle">Turn filter left</text>` },
  { label: "5. Prime", alt: "Fill 3 cups. One of three cups is full.", body: `
    <text x="16" y="30" font-weight="bold">Fill 3 cups</text>
    ${[0, 1, 2].map(i => `<path transform="translate(${50 + i * 60} 46)" d="M-14 0H14L10 36H-10Z"
      fill="${i ? surface.page : mint.text}" stroke="${text.ink}" stroke-width="2"/>`).join("")}
    <text x="110" y="110" text-anchor="middle">1 of 3</text>` },
  { label: "6. Confirm", alt: "Filter life is 100%. A check mark is below the full bar.", body: `${life(100)}
    <circle cx="110" cy="88" r="18" fill="${mint.text}"/>
    <path d="M101 88l6 7 12-14" fill="none" stroke="${surface.page}" stroke-width="3.5"/>` },
]
const filter = (above: boolean) => grid(3, dispenser.map(({ label, alt, body }, i) => ({
  name: "tap-" + (i + 1),
  ...(above ? { heading: label } : { caption: label }),
  alt,
  asset: screen(220, 124, body),
})))
const tapwell = p("Change the Tapwell filter in six steps. Each picture shows the display at that step.")

const control = (y: number, body: string) =>
  `<rect x="204" y="${y}" width="120" height="30" rx="${radius.base}" fill="${surface.page}" stroke="${text.faint}"/>${body}`
const pass = image({
  name: "trail-pass",
  alt: "Trail pass form. Date is 12 Jun, Group is 4 and Dog is on. A Reserve button is at the bottom.",
  asset: screen(340, 218, `
    <text x="16" y="30" font-weight="bold">Trail pass</text><path d="M0 44H340" stroke="${border.default}"/>
    <text x="16" y="78">Date</text><text x="16" y="120">Group</text><text x="16" y="160">Dog</text>
    ${control(58, `<text x="216" y="78" font-weight="bold">12 Jun</text>
      <path d="M298 69l7 7 7-7" fill="none" stroke="${text.ink}" stroke-width="2"/>`)}
    ${control(100, `<g text-anchor="middle"><text x="222" y="120">−</text>
      <text x="264" y="120" font-weight="bold">4</text><text x="306" y="120">+</text></g>`)}
    ${toggle(290, 146, true)}
    <rect x="16" y="176" width="308" height="32" rx="4" fill="${blue.solid}"/>
    <text x="170" y="197" text-anchor="middle" font-weight="bold" fill="${blue["on-solid"]}">Reserve</text>`),
})
const trail = p("The screen shows the Trail pass form with the values for this booking.")

const states = {
  Free: `<circle r="8" fill="${green.solid}"/>`,
  "In use": `<rect x="-8" y="-8" width="16" height="16" fill="${blue.solid}"/>`,
  Fault: `<path d="M0 -9L10 8H-10Z" fill="${red.text}"/>`,
}
type State = keyof typeof states
const machines: [string, State][] = [["Washer 1", "Free"], ["Washer 2", "Fault"], ["Washer 3", "In use"],
  ["Dryer 1", "In use"], ["Dryer 2", "Free"], ["Dryer 3", "Fault"]]
const laundry = (keyed: boolean) => image({
  name: keyed ? "laundry-key" : "laundry-words",
  alt: "Laundry room board. Washer 1 is free. Washer 2 has a fault. Washer 3 is in use. Dryer 1 is in use. Dryer 2 is free. Dryer 3 has a fault.",
  asset: screen(342, keyed ? 236 : 204, `
    <text x="14" y="30" font-weight="bold">Laundry room</text>
    ${machines.map(([name, state], i) => `<g transform="translate(${12 + i % 3 * 108} ${44 + Math.floor(i / 3) * 78})">
      <rect width="102" height="70" rx="4" fill="${surface.page}" stroke="${text.faint}"/>
      <text x="10" y="26" font-weight="bold">${name}</text>
      <g transform="translate(20 48)">${states[state]}</g>
      ${keyed ? "" : `<text x="36" y="53">${state}</text>`}</g>`).join("")}
    ${keyed ? Object.entries(states).map(([state, shape], i) => `<g transform="translate(${24 + i * 108} 216)">
      ${shape}<text x="16" y="5">${state}</text></g>`).join("") : ""}`),
})
const board = p("The laundry room board shows the state of each machine.")

export const imageAccess: Comparison[] = [
  {
    id: "ia-study-rooms",
    title: "Study room times",
    question: "Which study room becomes free at 3 pm, and how many seats does it have?",
    A: [booking, rooms(true)],
    B: [booking, rooms(false)],
  },
  {
    id: "ia-night-dim",
    title: "Night dim setting",
    question: "Where is Night dim on the Display screen, and is it on or off?",
    A: [dim, display(false)],
    B: [dim, display(true)],
  },
  {
    id: "ia-filter-change",
    title: "Filter change",
    question: "Which step shows a countdown, and how much time is left?",
    A: [tapwell, filter(false)],
    B: [tapwell, filter(true)],
  },
  {
    id: "ia-trail-pass",
    title: "Trail pass form",
    question: "Which setting do you change last before you select Reserve?",
    A: [trail, pass, step("Pick 12 Jun as the date."), step("Set Group to 4."), step("Turn on Dog."), step("Select Reserve.")],
    B: [trail, pass, p("Pick 12 Jun as the date, set Group to 4, turn on Dog, then select Reserve.")],
  },
  {
    id: "ia-laundry-board",
    title: "Laundry room board",
    question: "Which machines have a fault?",
    A: [board, laundry(true)],
    B: [board, laundry(false)],
  },
]

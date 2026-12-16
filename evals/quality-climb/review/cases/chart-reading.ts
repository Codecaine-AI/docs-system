import { tokens } from "@codecaine-ai/design-system"
import { type Comparison, block, table } from "../case"

const { surface, text, link, border } = tokens.light.color
const { font } = tokens.base

function figure(name: string, height: number, alt: string, body: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="${height}" viewBox="0 0 480 ${height}">
    <title>${alt}</title>
    <rect width="480" height="${height}" fill="${surface.page}"/>
    <g font-family="${font.family.sans}" font-size="${font.size["ui-lg"]}" fill="${text.ink}" text-anchor="middle">
      ${body}
    </g>
  </svg>`
  return block("image", { src: `./assets/images/${name}.svg`, alt }, undefined,
    `data:image/svg+xml,${encodeURIComponent(svg)}`)
}

const label = (x: number, y: number, value: string | number) => `<text x="${x}" y="${y}">${value}</text>`

// Keep the same plot geometry when the exact values move into a table.
const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
const routes = [
  { name: "Bay", values: [74, 81, 77, 83, 76, 86, 79] },
  { name: "Hill", values: [48, 43, 51, 47, 54, 49, 56] },
  { name: "Elm", values: [19, 26, 22, 28, 21, 31, 24] },
]
const counts = days.map((day, i) => [day, ...routes.map(route => String(route.values[i]))])

function boardings(numbers: boolean) {
  const x = (i: number) => 48 + i * 61
  const y = (value: number) => 268 - value * 2.3
  return figure(numbers ? "ferry-daily" : "ferry-week", 308,
    "Ferry boardings by day. Bay, Hill, Elm. " + counts.map(row => row.join(" ")).join(". "), `
    <g font-weight="bold">${label(240, 23, "Ferry boardings per day")}</g>
    ${[0, 20, 40, 60, 80, 100].map(v =>
      `<path d="M40 ${y(v)}H424" stroke="${border.default}"/>${label(18, y(v) + 5, v)}`).join("")}
    ${days.map((day, i) => label(x(i), 291, day)).join("")}
    ${routes.map(({ name, values }, row) => `
      <polyline points="${values.map((v, i) => `${x(i)},${y(v)}`).join(" ")}" fill="none"
        stroke="${link}" stroke-width="2" stroke-dasharray="${["none", "7 4", "2 3"][row]}"/>
      ${values.map((v, i) => `<circle cx="${x(i)}" cy="${y(v)}" r="3" fill="${link}"/>
        ${numbers ? label(x(i), y(v) - 9, v) : ""}`).join("")}
      ${label(450, y(values[6]!) + 5, name)}`).join("")}`)
}

const readings = [4, 2, 0, 3, null, 5, 4, 6]
function rain(mark: boolean) {
  const x = (i: number) => 60 + i * 55
  const y = (v: number) => 216 - v * 23
  const alt = readings.map((v, i) => `${i + 8}:00 ${v === null ? "no reading" : v + " mm"}`).join(", ")
  return figure(mark ? "orchard-gauge" : "orchard-rain", 264, "Rain in the previous hour. " + alt, `
    <g font-weight="bold">${label(240, 24, "Orchard rain in the previous hour (mm)")}</g>
    ${[0, 2, 4, 6].map(v => `<path d="M36 ${y(v)}H462" stroke="${border.default}"/>${label(20, y(v) + 5, v)}`).join("")}
    ${readings.map((v, i) => {
      const tick = label(x(i), 243, i + 8 + ":00")
      if (v === null) return tick + (mark ? `
        <rect x="${x(i) - 27.5}" y="58" width="55" height="158" fill="${link}" fill-opacity=".1" stroke="${link}" stroke-dasharray="4 3"/>
        ${label(x(i), 49, "No reading")}` : "")
      const prev = readings[i - 1]
      return tick + (prev == null ? "" : `<path d="M${x(i - 1)} ${y(prev)}L${x(i)} ${y(v)}" stroke="${link}" stroke-width="2"/>`) +
        `<circle cx="${x(i)}" cy="${y(v)}" r="4" fill="${link}"/>${label(x(i), y(v) - 10, v)}`
    }).join("")}`)
}

const tanks = {
  chartType: "line",
  title: "Water in the nursery tanks",
  summary: "Two tanks exceeded the 60 litre limit during the morning.",
  y: { label: "Water", unit: "L", min: 0 },
  data: {
    xType: "category",
    x: ["7 am", "8 am", "9 am", "10 am", "11 am", "Noon"],
    series: [
      { name: "Pine", values: [30, 40, 50, 55, 75, 80] },
      { name: "Ash", values: [40, 50, 70, 80, 90, 100] },
      { name: "Oak", values: [10, 20, 30, 35, 40, 50] },
    ],
  },
}

const jobs = [["Framing", 2, 6], ["Painting", 4, 8], ["Lighting", 7, 10]] as const
const deadlines = [["Plans", 3], ["Sign-off", 5], ["Power", 9]] as const
function stage(side: boolean) {
  const x = (day: number) => 94 + (day - 2) * 30
  const alt = jobs.map(([job, start, end]) => `${job} June ${start} through ${end}`)
    .concat(deadlines.map(([name, day]) => `${name} due June ${day}`)).join(". ")
  return figure(side ? "stage-build" : "stage-work", 244, alt, `
    <g font-weight="bold">${label(240, 23, "Stage construction in June")}</g>
    ${Array.from({ length: 9 }, (_, i) => `
      ${label(x(i + 2), 52, i + 2)}
      <path d="M${x(i + 2) - 15} 60V180" stroke="${border.default}"/>`).join("")}
    ${jobs.map(([name, start, end], i) => `
      ${label(40, 84 + i * 40, name)}
      <rect x="${x(start) - 14}" y="${70 + i * 40}" width="${30 * (end - start + 1) - 2}" height="18" rx="4" fill="${link}"/>`).join("")}
    <g font-weight="bold">${label(side ? 413 : 40, side ? 52 : 207, "Due")}</g>
    ${deadlines.map(([name, day], i) => side
      ? label(413, 84 + i * 40, `${day} · ${name}`)
      : `<path d="M${x(day)} 60V194" stroke="${text.ink}" stroke-dasharray="3 3"/>
         <path d="M${x(day)} 193l6 6-6 6-6-6Z" fill="${text.ink}"/>
         ${label(x(day), 226, name)}`).join("")}`)
}

const shifts = ["8 am", "10 am", "Noon", "2 pm", "4 pm"]
const stations = ["Arch", "Lake", "Mill", "Park"]
const bikes = [[8, 5, 3, 6, 9], [2, 4, 7, 8, 5], [6, 9, 4, 2, 3], [5, 3, 8, 7, 1]]
const shades = [.09, .29, 1]
const bands = ["1–3 Low", "4–6 Fair", "7–9 High"]
function racks(above: boolean) {
  const alt = stations.map((name, i) => name + " " + bikes[i]!.join(", ")).join(". ")
  return figure(above ? "bike-stops" : "bike-racks", 288,
    `Bikes available at ${shifts.join(", ")}. ${alt}. ${bands.join(", ")}.`, `
    <g font-weight="bold">${label(240, 24, "Bikes available at each stop")}</g>
    <g transform="translate(${above ? "64 89" : "12 58"})">
      ${shifts.map((time, i) => label(85 + i * 58, 10, time)).join("")}
      ${bikes.map((row, i) => `
        ${label(25, 42 + i * 42, stations[i]!)}
        ${row.map((v, j) => `
          <rect x="${57 + j * 58}" y="${17 + i * 42}" width="56" height="40" rx="3" fill="${link}" fill-opacity="${shades[Math.floor((v - 1) / 3)]}"/>
          <g fill="${v >= 7 ? text["on-solid"] : text.ink}">${label(85 + j * 58, 42 + i * 42, v)}</g>`).join("")}`).join("")}
    </g>
    ${bands.map((band, i) => `
      <g transform="translate(${above ? `${61 + i * 127} 44` : `367 ${108 + i * 42}`})">
        <rect width="18" height="18" rx="3" fill="${link}" fill-opacity="${shades[i]}"/>
        <text x="25" y="14" text-anchor="start">${band}</text>
      </g>`).join("")}`)
}

export const chartReading: Comparison[] = [
  {
    id: "cr-ferry-boardings",
    title: "Ferry passenger log",
    question: "How many passengers boarded the Hill ferry on Thursday and the Elm ferry on Saturday?",
    A: [boardings(false), table(["Day", ...routes.map(route => route.name)], counts)],
    B: [boardings(true)],
  },
  {
    id: "cr-orchard-rain",
    title: "Orchard rain gauge",
    question: "Which hour ended with no rain, and which hourly reading is missing?",
    A: [rain(true)],
    B: [rain(false)],
  },
  {
    id: "cr-nursery-tanks",
    title: "Nursery water limit",
    question: "Which tank first measured more than 60 litres, and how many hours later did Pine exceed that limit?",
    A: [block("chart", tanks)],
    B: [block("chart", { ...tanks, focal: "Ash" })],
  },
  {
    id: "cr-stage-deadlines",
    title: "Stage construction",
    question: "Which deadline falls while both framing and painting are in progress, and on what date?",
    A: [stage(false)],
    B: [stage(true)],
  },
  {
    id: "cr-bike-availability",
    title: "Bike rental stops",
    question: "How many bikes were at Lake at 10 am and at Mill at 2 pm? Which availability band applies to each?",
    A: [racks(false)],
    B: [racks(true)],
  },
]

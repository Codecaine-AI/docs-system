import { readFileSync } from "node:fs"
import { block, bullet, p, table, type Comparison } from "../case"

// Only these self-contained examples can supply a playable file or a frame.
// Both controls work without script, storage or access to a host application.
const printRun = "data:video/mp4;base64," + readFileSync(new URL("../media/print-run.mp4", import.meta.url)).toString("base64")
const video = block("video", { src: "./assets/videos/print-run.mp4", title: "Label run" }, undefined, printRun)
const sampleStyle = `<style>
  :root { color-scheme: light dark; font: 1rem/1.5 system-ui, sans-serif }
  main { padding: 1em }
  strong { display: block; font-size: 1.15em }
  label,summary { display: block; padding: .6em; border: 1px solid; border-radius: .5em; cursor: pointer }
  summary { display: list-item }
  input { width: 1.2em; height: 1.2em; vertical-align: middle }
  li { padding-block: .25em }
  main:has(input:checked) .booked { display: none }
</style>`
const schedule = `${sampleStyle}<main><strong>Saturday studio</strong>
<p>Open 9 am to noon</p>
<label><input type="checkbox"> Show open slots only</label>
<ul><li class="booked">9 am · Booked</li><li>10 am · Open</li><li>11 am · Open</li></ul></main>`
const booking = block("html", { title: "Studio calendar", html: schedule, height: 315 })
const sampleApp = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Depot board</title>${sampleStyle}<main><strong>West depot</strong>
<p>Pick a route to see its next departure.</p>
<details><summary>Orchard</summary><p>10:30 am · Bay 3</p></details>
<details><summary>Lake</summary><p>11:15 am · Bay 8</p></details>
</main></html>`
const depot = block("app-embed", { app: "depot-board", title: "Depot board", height: 310 },
  undefined, "data:text/html;charset=utf-8," + encodeURIComponent(sampleApp))
const station = block("app-embed", { app: "station-board", title: "Station board", height: 310 })

export function isReviewEmbed(type: string, props: unknown, asset: unknown) {
  return [booking, depot, station, video].some(f =>
    f.type === type && JSON.stringify(f.props) === JSON.stringify(props) && f.asset === asset)
}

const checkpoints = ["Check the file", "Print 24 labels", "Inspect the first sheet"]
const filter = p("Select Show open slots only to hide booked times.")
const unavailable = p("If the board is unavailable, take a ticket at the blue desk. Join the line for your ticket number.")
const hours = p("The station opens at 8 am. The board lists open counters.")

export const liveMedia: Comparison[] = [
  {
    id: "lm-print-run", title: "Inspect the Print Run",
    question: "When does inspection begin, and which sheet do you check?",
    A: [video, ...checkpoints.map((s, i) => bullet("0:0" + i * 4 + " · " + s))],
    B: [video, table(["Time", "Action"], checkpoints.map((s, i) => ["0:0" + i * 4, s]))],
  },
  {
    id: "lm-open-slots", title: "Studio Calendar",
    question: "Show open slots only. Which time disappears, and which is the first time left?",
    A: [booking, filter],
    B: [filter, booking],
  },
  {
    id: "lm-depot", title: "Next Orchard Departure",
    question: "Start the board and find the next Orchard departure. Which bay and time does it show?",
    A: [p("Select Orchard to see its departure time and bay."), depot],
    B: [p("The Orchard panel shows the departure time and bay."), depot],
  },
  {
    id: "lm-station", title: "Station Check-In",
    question: "The station board is offline. Where do you get your place in line?",
    A: [hours, station, unavailable],
    B: [hours, unavailable, station],
  },
  {
    id: "lm-playback", title: "Print Room Schedule",
    question: "Without playing the video, how long does printing take before inspection begins?",
    A: [video, p("Printing starts after four seconds. Inspection starts after eight seconds.")],
    B: [video, p("Printing runs from 0:04 to 0:08. Inspection starts at 0:08.")],
  },
]

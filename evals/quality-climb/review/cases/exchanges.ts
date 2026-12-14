import { type Comparison, code, h, p } from "../case"

const ferry = p("Wakebell lists the next departure for each ferry.")
const gull = code("GET /ferries/gull", "text")
const tern = code("GET /ferries/tern", "text")
const gullTime = code("gull departs 08:15", "text")
const ternTime = code("tern departs 08:40", "text")

const parcels = p("Wrapway assigns a pickup counter to each parcel. Responses follow request order.")
const parcelK = code("GET /parcels/K7", "text")
const parcelM = code("GET /parcels/M4", "text")
const parcelB = code("GET /parcels/B9", "text")
const west = code("Counter West", "text")
const north = code("Counter North", "text")
const east = code("Counter East", "text")

const looms = p("Threadbay reports the yarn weight for each loom. Responses follow request order.")
const ash = code("GET /looms/ash", "text")
const elm = code("GET /looms/elm", "text")
const fine = code("Yarn weight: fine", "text")
const bulky = code("Yarn weight: bulky", "text")

const stages = p("Cuefin assigns a sound check to each stage.")
const dune = code("GET /stages/dune", "text")
const reef = code("GET /stages/reef", "text")
const cove = code("GET /stages/cove", "text")
const duneCheck = code("dune sound check 14:20", "text")
const reefCheck = code("reef sound check 13:50", "text")
const coveCheck = code("cove sound check 15:10", "text")

const vans = p("Loadbird reports the space left in each van in whole crates.")
const vanR = code("GET /vans/R2", "text")
const vanT = code("GET /vans/T8", "text")
const vanP = code("GET /vans/P5", "text")
const roomR = code("R2 fits 6 crates", "text")
const roomT = code("T8 fits 11 crates", "text")
const roomP = code("P5 fits 8 crates", "text")

export const exchanges: Comparison[] = [
  {
    id: "exchanges-ferry",
    title: "Ferry departures",
    question: "Which version helps you find when the Tern leaves?",
    A: [ferry, h("Requests"), gull, tern, h("Responses"), gullTime, ternTime],
    B: [ferry, h("Gull"), gull, gullTime, h("Tern"), tern, ternTime],
  },
  {
    id: "exchanges-parcel",
    title: "Parcel pickup",
    question: "Which version helps you find the pickup counter for parcel M4?",
    A: [parcels, h("Parcel K7"), parcelK, west, h("Parcel M4"), parcelM, north, h("Parcel B9"), parcelB, east],
    B: [parcels, h("Requests"), parcelK, parcelM, parcelB, h("Responses"), west, north, east],
  },
  {
    id: "exchanges-loom",
    title: "Loom supplies",
    question: "Which version helps you choose the yarn weight for the Elm loom?",
    A: [looms, h("Requests"), ash, elm, h("Responses"), fine, bulky],
    B: [looms, h("Ash Loom"), ash, fine, h("Elm Loom"), elm, bulky],
  },
  {
    id: "exchanges-stage",
    title: "Stage schedule",
    question: "Which version helps you find when to start the Reef sound check?",
    A: [stages, h("Dune"), dune, duneCheck, h("Reef"), reef, reefCheck, h("Cove"), cove, coveCheck],
    B: [stages, h("Requests"), dune, reef, cove, h("Responses"), duneCheck, reefCheck, coveCheck],
  },
  {
    id: "exchanges-van",
    title: "Van loading",
    question: "Which version helps you choose the van with the least space left after loading 7 crates?",
    A: [vans, h("Requests"), vanR, vanT, vanP, h("Responses"), roomR, roomT, roomP],
    B: [vans, h("Van R2"), vanR, roomR, h("Van T8"), vanT, roomT, h("Van P5"), vanP, roomP],
  },
]

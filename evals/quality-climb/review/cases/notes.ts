import { type Comparison, block, bullet, group, p } from "../case"

const ferry = p("You have a ticket for the noon ferry to Alder Island.")
const closure = block("callout", { tone: "warning", title: "East Pier is closed" })
const boarding = bullet("Board at West Pier.")
const cutoff = bullet("The gate closes at 11:45.")
const ticket = p("Show your ticket at the gate.")

const quilt = p("You are washing a new Fern quilt for the first time.")
const dye = block("callout", { tone: "warning", title: "The dye can stain other fabrics" })
const wash = bullet("Wash the quilt separately.")
const dry = p("Hang the quilt to dry.")

const classVisit = p("Your class has booked a workshop at Birch Museum.")
const supplies = block("callout", { tone: "info", title: "The museum supplies paper and ink" })
const bring = bullet("Each student needs to bring an apron.")
const signIn = p("Sign in at the front desk when you arrive.")

const market = p("You have a stall at the Sunday market in Maple Square.")
const setup = block("callout", { tone: "info", title: "The market supplies tables and chairs" })
const tables = bullet("Collect folding tables from the south tent.")
const chairs = bullet("Collect chairs from the bandstand.")
const display = p("Post your stall number above the table.")

const print = p("You are making a banner for the Brook Street fair.")
const trim = block("callout", { tone: "warning", title: "The print shop trims the edges" })
const margin = bullet("Keep text at least 3 cm from each edge.")
const background = bullet("Extend the background 1 cm past each edge.")
const proof = p("Send a PDF to the print shop.")

export const notes: Comparison[] = [
  {
    id: "notes-ferry-boarding",
    title: "Alder Island ferry",
    question: "Where do you board, and when does the gate close?",
    A: [ferry, group(closure, boarding, cutoff), ticket],
    B: [ferry, closure, boarding, cutoff, ticket],
  },
  {
    id: "notes-quilt-wash",
    title: "First wash",
    question: "How do you wash the quilt to protect other fabrics?",
    A: [quilt, dye, wash, dry],
    B: [quilt, group(dye, wash), dry],
  },
  {
    id: "notes-museum-workshop",
    title: "Birch Museum workshop",
    question: "What must each student bring?",
    A: [classVisit, group(supplies, bring), signIn],
    B: [classVisit, supplies, bring, signIn],
  },
  {
    id: "notes-market-stall",
    title: "Sunday market",
    question: "Where do you collect tables and chairs?",
    A: [market, setup, tables, chairs, display],
    B: [market, group(setup, tables, chairs), display],
  },
  {
    id: "notes-banner-trim",
    title: "Fair banner",
    question: "What text margin and background extension does the banner need?",
    A: [print, group(trim, margin, background), proof],
    B: [print, trim, margin, background, proof],
  },
]

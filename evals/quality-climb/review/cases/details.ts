import { type Comparison, block, bullet, group, h, p, table } from "../case"
import { media } from "./media"

const reset = h("Reset the Timer")
const warning = block("callout", { tone: "warning", title: "You cannot undo a reset" })
const loss = bullet("Reset clears every split, including your fastest lap.")
const save = bullet("To keep your times, select Export before you reset.")
const confirm = p("Select Reset, then select Clear splits.")

const screenshot = media.find(pair => pair.id === "catalog-permissions")?.A.find(part => part.type === "image")
if (!screenshot) throw Error("Missing Spring catalog screenshot")
const status = block("callout", { tone: "info" }, "The Spring catalog is in review.")
const rule = bullet("Only the editor can change it during review.")

const album = p("Reed found 12 tracks.")
const passed = "Tracks 1 to 10 passed."
const missing = "Track 11 was missing."
const locked = "Track 12 was locked."

const comment = h("Review Comment")
const change = bullet("In step 3, replace Submit with Send.")
const before = bullet("Step 3 now says “Select Submit to share the draft.”")
const after = bullet("Change it to “Select Send to share the draft.”")
const reason = bullet("The button says Send.")

const guide = p("You have the Festival Guide open. Its two child pages are Map and Schedule.")

export const details: Comparison[] = [
  {
    id: "reset-lap-times",
    title: "Saving lap times",
    question: "Which version helps you keep your fastest lap when you reset the timer?",
    A: [reset, group(warning, loss, save), confirm],
    B: [reset, warning, loss, save, confirm],
  },
  {
    id: "spring-catalog-edits",
    title: "The Spring catalog",
    question: "Which version helps you tell who can change the price of an item today?",
    A: [screenshot, status, rule],
    B: [screenshot, group(status, rule)],
  },
  {
    id: "reed-track-results",
    title: "Album check",
    question: "Which version helps you tell how many tracks Reed skipped and why?",
    A: [album, bullet("10 checked. " + passed), bullet("2 skipped. Track 11 was missing and track 12 was locked.")],
    B: [
      album,
      group(bullet("10 checked."), bullet(passed)),
      group(bullet("2 skipped."), bullet(missing), bullet(locked)),
    ],
  },
  {
    id: "step-three-comment",
    title: "A change to step 3",
    question: "Which version helps you apply the reviewer’s edit to step 3?",
    A: [comment, group(change, before, after), reason],
    B: [comment, change, before, after, reason],
  },
  {
    id: "festival-guide-publishing",
    title: "Publishing the Festival Guide",
    question: "You want visitors to see the guide while the schedule stays private. Which version helps you choose?",
    A: [
      guide,
      bullet("Choose “Publish this page” to make only the Festival Guide public. Map and Schedule stay private."),
      bullet("Choose “Publish this section” to make the Festival Guide, Map and Schedule public."),
    ],
    B: [
      guide,
      table(["Action", "Festival Guide", "Map", "Schedule"], [
        ["Publish this page", "Public", "Private", "Private"],
        ["Publish this section", "Public", "Public", "Public"],
      ]),
    ],
  },
]

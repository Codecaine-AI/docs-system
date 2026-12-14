import { type Comparison, block, p, h, bullet, table } from "../case"

const note = (text: string) => block("callout", { tone: "info" }, text)
const step = (text: string) => block("list-item", { ordered: true }, text)
const reset = "Resetting the timer clears every split, including the fastest lap."
const remedy = "To keep the times, select Export before you reset the timer."

export const writing: Comparison[] = [
  {
    id: "headings",
    title: "Finding a deadline",
    question: "Your ferry leaves at 10 am. Which version makes the latest check-in time easier to find?",
    A: [
      h("When Does Check-In Close?"), p("Check in at least 20 minutes before departure."),
      h("Where Do I Show My Ticket?"), p("Show your ticket at the gate before you board."),
    ],
    B: [
      h("Check-In Deadline"), p("Check in at least 20 minutes before departure."),
      h("Ticket Check"), p("Show your ticket at the gate before you board."),
    ],
  },
  {
    id: "terminology",
    title: "Introducing a term",
    question: "You just joined the print shop. Which version helps you understand what a bleed is?",
    A: [p("Extend the photo 3 mm past the cut line. This extra strip is the bleed. It prevents a white edge when you trim the card.")],
    B: [p("A bleed is the extra strip of a photo beyond the cut line. Use a 3 mm bleed to prevent a white edge when you trim the card.")],
  },
  {
    id: "irreversible-reset",
    title: "A destructive action",
    question: "You need to keep a lap record. Which version helps you avoid losing it?",
    A: [h("Reset the Timer"), note(reset + " " + remedy), p("Select Reset, then select Clear splits.")],
    B: [h("Reset the Timer"), p(reset + " " + remedy), p("Select Reset, then select Clear splits.")],
  },
  {
    id: "units",
    title: "Measurement units",
    question: "Which version makes it easier to set the two timers for a dark roast?",
    A: [table(["Roast", "Steep", "Drain"], [["Light", "210 seconds", "40 seconds"], ["Medium", "180 seconds", "35 seconds"], ["Dark", "150 seconds", "30 seconds"]])],
    B: [table(["Roast", "Steep (seconds)", "Drain (seconds)"], [["Light", "210", "40"], ["Medium", "180", "35"], ["Dark", "150", "30"]])],
  },
  {
    id: "optional-step",
    title: "An optional step",
    question: "You want to submit a claim without a photo. Which version makes that path clearer?",
    A: [step("Open the claim."), step("Enter the receipt number."), step("Attach a photo of the receipt (optional)."), step("Select Submit.")],
    B: [step("Open the claim."), step("Enter the receipt number."), step("Select Submit."), h("Optional Photo"), p("You can attach a photo of the receipt after you enter the number and before you submit the claim.")],
  },
]

export const handoff: Comparison[] = [
  {
    id: "editing-access",
    title: "Review access",
    question: "A guest needs to flag an error. Which version makes their options clearer?",
    A: [table(["Action", "Guest", "Editor"], [["Read the draft", "Yes", "Yes"], ["Leave a note", "Yes", "Yes"], ["Change the draft", "No", "Yes"]])],
    B: [p("Guests and editors can read the draft and leave notes."), p("Only editors can change the draft.")],
  },
  {
    id: "merge-conflict",
    title: "An edit conflict",
    question: "Two editors changed the same paragraph. Which version helps you keep both changes?",
    A: [p("Your draft and the published page contain different edits to the same paragraph."), step("Copy your paragraph."), step("Reload the published page."), step("Add your changes to the new paragraph.")],
    B: [p("Copy your paragraph before reloading the published page."), p("Another editor changed the same paragraph. After you reload, add your changes to their version.")],
  },
  {
    id: "review-comment",
    title: "A specific comment",
    question: "Which review comment makes the requested change easier to apply?",
    A: [p("The button says Send, but step 3 says Submit. Change Submit to Send so readers can match the step to the button.")],
    B: [p("In step 3, replace Submit with Send. This matches the button label.")],
  },
  {
    id: "publish-scope",
    title: "Publishing scope",
    question: "A draft has two child pages. Which version makes it clearer what goes live?",
    A: [h("Publish This Page"), p("Publish the open page only. Both child pages stay private."), h("Publish This Section"), p("Publish the open page and both child pages.")],
    B: [table(["Selection", "Open page", "Both child pages"], [["Publish this page", "Public", "Private"], ["Publish this section", "Public", "Public"]])],
  },
  {
    id: "archive-links",
    title: "Archived links",
    question: "You own a handbook with links to old pages. Which version helps you decide what to update?",
    A: [h("After Archiving"), bullet("Direct links still open the archived page."), bullet("Search no longer lists the page."), bullet("To send readers to the new page, replace the old links.")],
    B: [h("Update Links to Archived Pages"), p("Replace old links to send readers to the new page. Archiving removes a page from search, but direct links still open it.")],
  },
]

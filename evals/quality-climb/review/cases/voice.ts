import { type Comparison, h, p } from "../case"

export const voice: Comparison[] = [
  {
    id: "orchard-crates",
    title: "Orchard Crates",
    question: "Where does a crate with a blue tag go?",
    A: [
      h("Sort the Apple Crates"),
      p("If the tag is green, take the crate to the farm stand. If the tag is blue, take the crate to the cider press."),
    ],
    B: [
      h("Sort the Apple Crates"),
      p("Take the crate to the farm stand if the tag is green. Take the crate to the cider press if the tag is blue."),
    ],
  },
  {
    id: "costume-returns",
    title: "Costume Returns",
    question: "What goes in the coat pocket?",
    A: [
      h("Return a Stage Coat"),
      p("Pin the costume number to the collar. Slip the rental card into the coat pocket. Hang the coat on the returns rack."),
    ],
    B: [
      h("Return a Stage Coat"),
      p("You pin the costume number to the collar. You slip the rental card into the coat pocket. You hang the coat on the returns rack."),
    ],
  },
  {
    id: "loom-setup",
    title: "Loom Setup",
    question: "Which threads need to be tight before weaving?",
    A: [
      h("Check the Loom"),
      p("The warp (the threads that run lengthwise on the loom) must be tight before weaving. Check for slack across the full width."),
    ],
    B: [
      h("Check the Loom"),
      p("The warp consists of threads that run lengthwise on the loom. It must be tight before weaving. Check for slack across the full width."),
    ],
  },
  {
    id: "rink-opening",
    title: "Rink Opening",
    question: "As the rink attendant, when do you unlock the gate?",
    A: [
      h("Open the Rink"),
      p("You count the skaters in line and record the total on the morning sheet. You unlock the gate at 9 am."),
    ],
    B: [
      h("Open the Rink"),
      p("The rink attendant counts the skaters in line and records the total on the morning sheet. The rink attendant unlocks the gate at 9 am."),
    ],
  },
  {
    id: "choir-playback",
    title: "Choir Playback",
    question: "Which control lets you hear only the alto part?",
    A: [
      h("Practice a Choir Part"),
      p("Select Mute on the alto track to hear the choir without the altos. Select Solo on the alto track to hear only the altos."),
    ],
    B: [
      h("Practice a Choir Part"),
      p("To hear the choir without the altos, select Mute on the alto track. To hear only the altos, select Solo on the alto track."),
    ],
  },
]

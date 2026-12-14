import { type Comparison, h, p } from "../case"

export const phrasing: Comparison[] = [
  {
    id: "kite-lines",
    title: "Kite Lines",
    question: "Which lines must be free of tangles before launch?",
    A: [
      h("Check the Kite"),
      p("The bridle is the set of lines that connect the kite to the flying line. It must be free of tangles before launch. Check each line from end to end."),
    ],
    B: [
      h("Check the Kite"),
      p("The bridle (the set of lines that connect the kite to the flying line) must be free of tangles before launch. Check each line from end to end."),
    ],
  },
  {
    id: "chess-clock",
    title: "Chess Clock",
    question: "Which button shows the number of moves?",
    A: [
      h("Read the Chess Clock"),
      p("To see the time left, press Clock. To see the number of moves, press Log."),
    ],
    B: [
      h("Read the Chess Clock"),
      p("Press Clock to see the time left. Press Log to see the number of moves."),
    ],
  },
  {
    id: "harbor-lights",
    title: "Harbor Lights",
    question: "As the harbor keeper, when do you switch on the pier lights?",
    A: [
      h("Start the Evening Watch"),
      p("The harbor keeper counts the boats at the dock and enters the total in the log. The harbor keeper switches on the pier lights at sunset."),
    ],
    B: [
      h("Start the Evening Watch"),
      p("You count the boats at the dock and enter the total in the log. You switch on the pier lights at sunset."),
    ],
  },
  {
    id: "dog-show",
    title: "Dog Show",
    question: "Which ring do you use for the puppy class?",
    A: [
      h("Find Your Ring"),
      p("Take your dog to the west ring if you entered the adult class. Take your dog to the east ring if you entered the puppy class."),
    ],
    B: [
      h("Find Your Ring"),
      p("If you entered the adult class, take your dog to the west ring. If you entered the puppy class, take your dog to the east ring."),
    ],
  },
  {
    id: "fossil-kit",
    title: "Fossil Kit",
    question: "What goes in the mesh pouch?",
    A: [
      h("Pack a Fossil Kit"),
      p("You wrap the fossil in felt. You tuck the brush into the mesh pouch. You clip the field guide to the lid."),
    ],
    B: [
      h("Pack a Fossil Kit"),
      p("Wrap the fossil in felt. Tuck the brush into the mesh pouch. Clip the field guide to the lid."),
    ],
  },
]

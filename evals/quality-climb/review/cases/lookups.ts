import { type Comparison, h, p, table } from "../case"

const trails = ["Trail", "Walk time (min)"]
const alder = ["Alder", "28"]
const birch = ["Birch", "16"]
const cedar = ["Cedar", "35"]
const elm = ["Elm", "24"]
const larch = ["Larch", "12"]
const pine = ["Pine", "31"]
const willow = ["Willow", "19"]

const sacks = [
  ["Up to 2", "Blue"],
  ["Over 2 and up to 5", "Gold"],
  ["Over 5 and up to 10", "Red"],
  ["Over 10", "Green"],
]

const classes = ["Class", "Room", "Start"]
const clay = [["Tiles", "6", "09:30"], ["Bowls", "2", "11:00"], ["Beads", "4", "13:15"]]
const glass = [["Tiles", "3", "10:00"], ["Bowls", "5", "12:30"], ["Beads", "1", "14:45"]]

const hours = ["Rink", "Opens", "Closes"]
const frost = ["Frost", "08:00", "18:00"]
const drift = ["Drift", "10:00", "21:00"]
const snow = ["Snow", "09:00", "20:00"]
const exception = "Fri: 16:00"

export const lookups: Comparison[] = [
  {
    id: "lookups-trails",
    title: "Walking trails",
    question: "Which version helps you find the two quickest trails and their walking times?",
    A: [table(trails, [alder, birch, cedar, elm, larch, pine, willow])],
    B: [table(trails, [larch, birch, willow, elm, alder, pine, cedar])],
  },
  {
    id: "lookups-sacks",
    title: "Coffee sack labels",
    question: "Which version helps you find the label color for a coffee sack that weighs exactly 5 kg?",
    A: [table(["Label", "Weight (kg)"], sacks.map(([weight, label]) => [label, weight]))],
    B: [table(["Weight (kg)", "Label"], sacks)],
  },
  {
    id: "lookups-cabin",
    title: "Cabin rentals",
    question: "Which version helps you find the cabin that sleeps four and has a stove and a dock?",
    A: [table(["Cabin", "Sleeps", "Stove", "Dock"], [
      ["Wren", "2", "Yes", "No"],
      ["Finch", "4", "No", "Yes"],
      ["Heron", "4", "Yes", "Yes"],
    ])],
    B: [table(["Cabin", "Wren", "Finch", "Heron"], [
      ["Sleeps", "2", "4", "4"],
      ["Stove", "Yes", "No", "Yes"],
      ["Dock", "No", "Yes", "Yes"],
    ])],
  },
  {
    id: "lookups-workshop",
    title: "Craft workshops",
    question: "Which version helps you find the room and start time for the glass beads class?",
    A: [h("Clay"), table(classes, clay), h("Glass"), table(classes, glass)],
    B: [table(["Material", ...classes], [
      ...clay.map(row => ["Clay", ...row]),
      ...glass.map(row => ["Glass", ...row]),
    ])],
  },
  {
    id: "lookups-rink",
    title: "Ice rink hours",
    question: "Which version helps you find when the Lake rink closes on Friday and Saturday?",
    A: [table(hours, [frost, drift, ["Lake", "09:00", "19:00*"], snow]), p("* " + exception)],
    B: [table(hours, [frost, drift, ["Lake", "09:00", "19:00 (" + exception + ")"], snow])],
  },
]

import { type Comparison, block, bullet, code, h } from "../case"

const palette = "studio/ink/palette.json"
const menus = ["cafe", "deli"].flatMap(shop => [
  `menus/${shop}/items.csv`,
  `menus/${shop}/prices.csv`,
])
const atlas = [
  { folder: "layers", names: ["lakes.svg", "roads.svg"] },
  { folder: "symbols", names: ["camp.svg", "peak.svg", "well.svg"] },
]
const timers = [
  { path: "dryer.env", text: "MINUTES=35" },
  { path: "washer.env", text: "MINUTES=50" },
]
const kiln = [
  { path: "bisque.csv", note: "First firing" },
  { path: "glaze.csv", note: "Final firing" },
  { path: "test.csv", note: "Sample tiles" },
]

export const files: Comparison[] = [
  {
    id: "ink-palette",
    title: "Studio colors",
    question: "What is the full path to palette.json?",
    A: [code(palette)],
    B: [block("file-tree", { entries: [{ path: palette }] })],
  },
  {
    id: "shop-menus",
    title: "Shop menus",
    question: "Which two paths give you the cafe prices and the deli items?",
    A: [block("file-tree", { entries: menus.map(path => ({ path })) })],
    B: menus.map(path => bullet(path)),
  },
  {
    id: "trail-atlas",
    title: "Trail atlas",
    question: "Which files sit directly inside atlas, outside its subfolders?",
    A: [
      ...atlas.flatMap(({ folder, names }) => [h("atlas/" + folder + "/"), ...names.map(name => bullet(name))]),
      h("atlas/"),
      bullet("index.svg"),
      bullet("key.svg"),
    ],
    B: [
      block("file-tree", {
        entries: [
          ...atlas.flatMap(({ folder, names }) => names.map(name => ({ path: `atlas/${folder}/${name}` }))),
          { path: "atlas/index.svg" },
          { path: "atlas/key.svg" },
        ],
      }),
    ],
  },
  {
    id: "laundry-timers",
    title: "Laundry timers",
    question: "Which file sets the longer cycle, and by how many minutes?",
    A: [block("file-explorer", { entries: timers.map(({ path, text }) => ({ path, note: `\`${text}\`` })) })],
    B: timers.flatMap(({ path, text }) => [h(path), code(text)]),
  },
  {
    id: "kiln-schedules",
    title: "Kiln schedules",
    question: "Which file sets the schedule for the first firing?",
    A: [
      block("file-tree", { entries: kiln.map(({ path }) => ({ path })) }),
      ...kiln.map(({ path, note }) => bullet(`${path} (${note})`)),
    ],
    B: [block("file-tree", { entries: kiln })],
  },
]

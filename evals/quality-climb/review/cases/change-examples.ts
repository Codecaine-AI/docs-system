import { type Comparison, block, code, h, p } from "../case"

const templates = p("Larkpost reorganized its email templates. The change touches five files.")
const moved = [
  { path: "mail/hello.html", change: "renamed", from: "intro/hi.html" },
  { path: "mail/bill.html", change: "renamed", from: "mail/invoice.html" },
  { path: "mail/reset.html", change: "modified" },
  { path: "intro/tour.html", change: "removed" },
  { path: "send/mailer.ts", change: "modified" },
]

const backup = p("Pondlight’s upload update touches nine files. Two of them hold settings.")
const settings = [
  { path: "settings/backup.toml", line: "retries = 4" },
  { path: "settings/network.toml", line: "timeout_s = 30" },
]
const touched = [
  "app/queue.ts",
  "app/retry.ts",
  "app/upload.ts",
  "docs/limits.md",
  ...settings.map(({ path }) => path),
  "tests/queue.test.ts",
  "tests/retry.test.ts",
  "tests/upload.test.ts",
]
// Six rows show the app and docs folders. The settings rows start below the fold.
const visibleRows = 6
const noteAt = Object.fromEntries(settings.map(({ path, line }) => [path, `\`${line}\``]))

const printer = p("Tagfinch wrote these eight lines for job 5512. Support matches each line exactly, including spaces.")
const before = ["JOB 5512 ACCEPTED", "LBL 01 OK", "LBL 02 OK"]
const cycle = ["LBL 03 SKEW 2.1", "LBL 03 REPRINT", "LBL 03 OK"]
const after = ["LBL 04 OK", "JOB 5512 CLOSED 4/4"]
const cycleNote = "One reprint cycle. Support needs every line in it."

const beds = p("Mossline returns one reply for each bed’s watering plan, in request order.")
const plan = (bed: string) => code(`GET /beds/${bed}/water-plan`)
const fern = code('200 OK\n{\n  "litres": 12,\n  "start": "06:30",\n  "minutes": 18,\n  "valve": "north-2",\n  "sensor": "ok"\n}')
const moss = code('423 Locked\n{\n  "error": "valve_in_service",\n  "valve": "east-1",\n  "locked_by": "repair",\n  "retry_at": "09:15"\n}')
const sage = code('200 OK\n{\n  "litres": 7,\n  "start": "07:10",\n  "minutes": 11,\n  "valve": "east-4",\n  "sensor": "ok"\n}')

const lanes = p("Pinhollow returns one reply for each lane, in request order.")
const lane = (number: number) => code(`GET /lanes/${number}`)
const lane3 = code("200 OK\nlane 3 free until 21:00")
const lane5 = code("200 OK\nlane 5 free until 22:00")
const lane8 = code("409 Conflict\nlane 8 booked until 19:30")

export const changeExamples: Comparison[] = [
  {
    id: "ce-template-move",
    title: "Email templates",
    question: "A script still opens intro/hi.html. Which full path must it open after this change?",
    A: [templates, block("file-tree", { entries: moved })],
    B: [templates, block("file-explorer", { entries: moved })],
  },
  {
    id: "ce-backup-settings",
    title: "Backup settings",
    question: "You want failed uploads to retry six times. Which file do you edit, and which exact line do you replace?",
    A: [
      backup,
      block("file-explorer", {
        maxRows: visibleRows,
        entries: touched.map(path => ({ path, ...(noteAt[path] ? { note: noteAt[path] } : {}) })),
      }),
    ],
    B: [
      backup,
      block("file-explorer", { maxRows: visibleRows, entries: touched.map(path => ({ path })) }),
      ...settings.flatMap(({ path, line }) => [p(path), code(line, "toml")]),
    ],
  },
  {
    id: "ce-label-reprint",
    title: "Label printer log",
    question: "Support asks for the reprint cycle of job 5512. Which exact lines do you send?",
    A: [printer, code(before.join("\n")), p(cycleNote), code(cycle.join("\n")), code(after.join("\n"))],
    B: [
      printer,
      block("code", {
        language: "text",
        annotations: [{ lines: "4-6", note: cycleNote }],
      }, [...before, ...cycle, ...after].join("\n")),
    ],
  },
  {
    id: "ce-watering-plans",
    title: "Watering plans",
    question: "Which bed’s request failed, with what status, and when can the caller retry?",
    A: [beds, h("Requests"), plan("fern"), plan("moss"), plan("sage"), h("Replies"), fern, moss, sage],
    B: [beds, h("Fern"), plan("fern"), fern, h("Moss"), plan("moss"), moss, h("Sage"), plan("sage"), sage],
  },
  {
    id: "ce-lane-status",
    title: "Bowling lanes",
    question: "Which lane’s request failed, with what status, and when does that lane become free?",
    A: [lanes, h("Lane 3"), lane(3), lane3, h("Lane 5"), lane(5), lane5, h("Lane 8"), lane(8), lane8],
    B: [lanes, h("Requests"), lane(3), lane(5), lane(8), h("Replies"), lane3, lane5, lane8],
  },
]

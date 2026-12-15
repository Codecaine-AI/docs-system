import { createHash } from "node:crypto"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { Console, Effect, Option, Schema } from "effect"
import { validateInteractiveCanvasDocument, type InteractiveCanvasDocument } from "@codecaine-ai/canvas/schema"
import { checkStateProps, validateDocDocument } from "@codecaine-ai/docs-model"
import { attempt, io, runScript, ScriptFailure } from "../../../scripts/lib/script-failure"
import { checks, evaluate } from "./checks"
import development from "./sources.json"
import transfer from "./reader-sources.json"

// Keep the new subjects out of routine guide tuning and out of the A/B bundle.
export const sources = [...development, ...transfer]

const sha = (input: string) => createHash("sha256").update(input).digest("hex")
const digest = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/))
const manifest = Schema.Struct({
  label: Schema.NonEmptyString,
  model: Schema.NonEmptyString,
  effort: Schema.NonEmptyString,
  revision: Schema.NonEmptyString,
  guide: digest,
  instructions: digest,
  settings: Schema.NonEmptyString,
})

export const packets = sources.map(({ id, title, reader, source }) => {
  const input = "Title: " + title + "\nAudience: " + reader + "\n\nSource:\n" + source
  return { id, input, sourceHash: sha(input) }
})

export const questions = sources.map(({ id, question }) => ({ id, question }))

// `boards` is optional. It maps a canvas block ID to the `canvas` value that
// `docs_component_read` returns for that block.
const page = Schema.Struct({
  sourceHash: digest,
  doc: Schema.Unknown,
  boards: Schema.optionalKey(Schema.Record(Schema.String, Schema.Unknown)),
})
const parsePage = Schema.decodeUnknownSync(page)

export function scorePage(id: string, raw: unknown) {
  const packet = packets.find(item => item.id === id)
  const data = parsePage(raw)
  if (!packet || data.sourceHash !== packet.sourceHash) throw new Error(id + ": source mismatch")
  const checked = validateDocDocument(data.doc)
  if (!checked.ok) throw new Error(id + ": invalid document " + JSON.stringify(checked.issues))
  const doc = checked.document
  if (!doc.blocks[doc.root].children.length || doc.title !== sources.find(source => source.id === id)?.title) {
    throw new Error(id + ": empty or mismatched page")
  }
  for (const block of Object.values(doc.blocks)) {
    const problems = checkStateProps(block.type, block.props)
    if (problems.length) throw new Error(id + "/" + block.id + ": " + JSON.stringify(problems))
  }
  const boards = new Map<string, InteractiveCanvasDocument>()
  for (const [blockId, raw] of Object.entries(data.boards ?? {})) {
    if (!Object.hasOwn(doc.blocks, blockId) || doc.blocks[blockId].type !== "canvas") {
      throw new Error(id + "/" + blockId + ": each key in boards must be the ID of a canvas block on the page")
    }
    const board = validateInteractiveCanvasDocument(raw)
    if (!board.ok) throw new Error(id + "/" + blockId + ": invalid board " + JSON.stringify(board.issues))
    boards.set(blockId, board.document)
  }
  // An export with no boards keeps the fields and hashes it had before boards existed.
  const boardsHash = data.boards ? { boardsHash: sha(JSON.stringify(data.boards)) } : {}
  return { id, sourceHash: data.sourceHash, documentHash: sha(JSON.stringify(data.doc)), ...boardsHash, results: evaluate(id, doc, boards) }
}

type Run = typeof manifest.Type
type Page = ReturnType<typeof scorePage>
// A reviewer assigns one verdict per reference answer after the reader responds.
// Keep the response private. Neither a layout match nor a missing review earns credit.
const grade = Schema.Struct({
  id: Schema.NonEmptyString,
  documentHash: digest,
  boardsHash: Schema.optionalKey(digest),
  response: Schema.String.check(Schema.isPattern(/\S/)),
  verdicts: Schema.Array(Schema.Literals(["correct", "missing", "incorrect"])),
})
const parseGrades = Schema.decodeUnknownOption(Schema.Struct({ suite: digest, grades: Schema.Array(grade) }))

export function gradeReaders(suite: string, pages: Page[], raw: unknown) {
  // A decoder error can quote a private response. Report the field requirements only.
  const parsed = parseGrades(raw)
  if (Option.isNone(parsed)) throw new Error("Invalid grades. Check hashes, nonempty responses and verdicts.")
  const data = parsed.value
  if (data.suite !== suite) throw new Error("Different suite or selection")
  const grades = new Map(data.grades.map(row => [row.id, row]))
  if (grades.size !== data.grades.length || grades.size !== pages.length) throw new Error("Incomplete or duplicate grades")
  const tasks = pages.map(({ id, documentHash, boardsHash }) => {
    const row = grades.get(id)
    if (!row || row.documentHash !== documentHash || row.boardsHash !== boardsHash) throw new Error(id + ": different page")
    if (row.verdicts.length !== sources.find(source => source.id === id)?.answers.length) {
      throw new Error(id + ": grade each reference answer")
    }
    return { id, verdicts: row.verdicts, complete: row.verdicts.every(v => v === "correct") }
  })
  const facts = tasks.flatMap(task => task.verdicts)
  return {
    tasks, successful: tasks.filter(t => t.complete).length, total: tasks.length,
    facts: {
      correct: facts.filter(v => v === "correct").length, missing: facts.filter(v => v === "missing").length,
      incorrect: facts.filter(v => v === "incorrect").length, total: facts.length,
    },
  }
}

export function compare(a: Run, b: Run, before: Page[], after: Page[]) {
  for (const key of ["settings", "instructions", "effort"] as const) {
    if (a[key] !== b[key]) throw new Error("Different " + key)
  }
  const modelChanged = a.model !== b.model
  const guideChanged = a.guide !== b.guide
  const revisionChanged = a.revision !== b.revision
  if (modelChanged && (guideChanged || revisionChanged)) throw new Error("Model and guide or revision both changed")
  if (before.length !== after.length || before.some((p, i) =>
    p.id !== after[i].id || p.sourceHash !== after[i].sourceHash)) throw new Error("Different sources")
  const axis = modelChanged ? "model" : guideChanged && revisionChanged ? "guide and revision"
    : guideChanged ? "guide" : revisionChanged ? "revision" : "repeat"
  const earlier = new Map(before.flatMap(p => p.results.map(r => [r.id, r.passed] as const)))
  const changes = { newlyPassing: [] as string[], newlyFailing: [] as string[], stillPassing: [] as string[], stillFailing: [] as string[] }
  for (const result of after.flatMap(p => p.results)) {
    const was = earlier.get(result.id)
    if (was === undefined) throw new Error("Different checks")
    earlier.delete(result.id)
    const key = result.passed ? (was ? "stillPassing" : "newlyPassing") : (was ? "newlyFailing" : "stillFailing")
    changes[key].push(result.id)
  }
  if (earlier.size) throw new Error("Different checks")
  return { axis, revisionChanged, ...changes }
}

const readJson = (file: string) => io(() => readFile(file, "utf8")).pipe(
  Effect.flatMap(text => attempt(() => JSON.parse(text) as unknown)),
)

const load = Effect.fn("load")(function* (folder: string, ids: string[]) {
  const raw = yield* readJson(join(folder, "run.json"))
  const run = yield* attempt(() => Schema.decodeUnknownSync(manifest)(raw))
  const pages = yield* Effect.forEach(ids, id => Effect.gen(function* () {
    const exported = yield* readJson(join(folder, id + ".json"))
    return yield* attempt(() => scorePage(id, exported))
  }))
  const results = pages.flatMap(p => p.results)
  const readerOnly = pages.filter(p => !p.results.length).map(p => p.id)
  const tally = (rows: typeof results) => ({ passed: rows.filter(r => r.passed).length, total: rows.length })
  return {
    run, ...tally(results), readerOnly,
    sourceMatches: tally(results.filter(r => r.measure === "source")),
    layoutMatches: tally(results.filter(r => r.measure === "layout")),
    pages,
  }
})

const main = Effect.gen(function* () {
  const [command, ...args] = Bun.argv.slice(2)
  const usage = new ScriptFailure({ message: "Use packets | questions | review | score DIR | grade DIR | compare BEFORE AFTER, optionally followed by --transfer or --only id,id" })
  const selection = args.indexOf("--only")
  if (selection >= 0 && selection !== args.length - 2) return yield* usage
  const useTransfer = args.indexOf("--transfer")
  if (useTransfer >= 0 && (selection >= 0 || useTransfer !== args.length - 1)) return yield* usage
  if (useTransfer >= 0) args.pop()
  const ids = selection < 0 ? (useTransfer >= 0 ? transfer : development).map(p => p.id) : args.splice(selection)[1].split(",")
  if (new Set(ids).size !== ids.length || ids.some(id => !packets.some(p => p.id === id))) return yield* usage
  if (command === "packets" && !args.length) return packets.filter(p => ids.includes(p.id))
  if (command === "questions" && !args.length) return questions.filter(p => ids.includes(p.id))
  if (command === "review" && !args.length) return sources.filter(s => ids.includes(s.id))
  if (!(((command === "score" || command === "grade") && args.length === 1) || (command === "compare" && args.length === 2))) return yield* usage
  // Always rescore both sets under the same evaluator. Missing pages are errors, never silent skips.
  const files = ["boards.ts", "paths.ts", "checks.ts", "run.ts", "../../../packages/docs-viewer/src/components/code/annotations.ts"]
  if (transfer.some(task => ids.includes(task.id))) files.push("reader-review.md")
  const code = yield* Effect.forEach(files, path => io(() => readFile(join(import.meta.dir, path), "utf8")))
  const suite = sha(JSON.stringify({ sources, checks, ids, code }))
  const before = yield* load(args[0], ids)
  if (command === "score") return { suite, ...before }
  if (command === "grade") {
    const grades = yield* readJson(join(args[0], "grades.json")).pipe(
      Effect.mapError(() => new ScriptFailure({ message: "Cannot read grades.json. Check the path and JSON syntax." })),
    )
    const readers = yield* attempt(() => gradeReaders(suite, before.pages, grades))
    return { suite, run: before.run, readers }
  }
  const after = yield* load(args[1], ids)
  const delta = yield* attempt(() => compare(before.run, after.run, before.pages, after.pages))
  return { suite, ...delta, before, after }
})

if (import.meta.main) await runScript(main.pipe(Effect.flatMap(result => Console.log(JSON.stringify(result, null, 2)))))

// The browser check of StepLine.ts: the focused island's EditLine mount writes the island's
// text, places a requested caret once per request and reports it, adopts an outside change
// only while no local keystrokes are pending, gives way to a new adopt revision, and leaves
// nothing behind.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../../effect-ui/testing/browser-check"

type State = { text: string | null; editing: string | null; label: string | null; focused: boolean; offset: number | null; placed: string[] }

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/StepLine.page.ts") })
}, 60_000)
afterAll(() => check?.close())

const state = () => check.call<State>("state")
const until = (test: (value: State) => boolean) => eventually(state, test)

test("the island takes its text, the caret it was asked for, and outside changes only when it holds none of its own", async () => {
  const base = await check.call("counts")
  await check.call("mount", { text: "Deep with a `chip`", adoptRevision: 0, caret: { offset: 5, seq: 1 } })

  // The raw text, backticks and all, with the caret where the request said, reported once.
  let now = await until((value) => value.focused)
  expect(now).toMatchObject({ text: "Deep with a `chip`", editing: "true", label: "Step 0.1", offset: 5, placed: ["0.1"] })

  // An outside rename lands while the island shows what it was given: adopted.
  await check.call("setProps", { text: "Renamed elsewhere", adoptRevision: 0, caret: { offset: 5, seq: 1 } })
  now = await until((value) => value.text === "Renamed elsewhere")
  // The same request is not placed twice.
  expect(now.placed).toEqual(["0.1"])

  // Local keystrokes are pending: an outside change does not overwrite them.
  await check.call("typeLocally", "typed here")
  await check.call("setProps", { text: "Another outside edit", adoptRevision: 0, caret: { offset: 5, seq: 1 } })
  await new Promise((resolve) => setTimeout(resolve, 100))
  expect((await state()).text).toBe("typed here")

  // A new adopt revision says those keystrokes are dead: the model wins.
  await check.call("setProps", { text: "Another outside edit", adoptRevision: 1, caret: { offset: 5, seq: 1 } })
  now = await until((value) => value.text === "Another outside edit")
  expect(now.offset).toBe("Another outside edit".length)

  // A new request places the caret again.
  await check.call("setProps", { text: "Another outside edit", adoptRevision: 1, caret: { offset: 0, seq: 2 } })
  now = await until((value) => value.placed.length === 2)
  expect(now.offset).toBe(0)

  await check.call("unmount")
  expect(await check.call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

// The browser check of notes-below.ts: the MeasureNotesBelow mount puts the side notes under
// their rows when the side-by-side layout does not fit, and measures again on a width change.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "notes-below.page.ts") })
}, 60_000)
afterAll(() => check?.close())
beforeEach(() => check.reload())

const below = (value: string) =>
  eventually(() => check.page.locator("[data-testid='rows']").getAttribute("data-notes-below"), (now) => now === value)

test("the notes go below when the rows are crowded, and back beside them when the box is wide again", async () => {
  const { call } = check
  await call("mount", 400)
  // 300px of content in 400px: side by side.
  await below("false")

  await call("resize", 200)
  await below("true")
  // Below, the mount does not measure: a narrower box changes nothing.
  await call("resize", 150)
  await check.page.waitForTimeout(100)
  await below("true")

  // Wide again: the mount goes back to side by side, measures, and stays there.
  await call("resize", 500)
  await below("false")
  // Still too narrow for side by side: it goes back to side by side to measure, then below again.
  await call("resize", 200)
  await below("true")
  await call("resize", 250)
  await check.page.waitForTimeout(100)
  await below("true")
  expect(check.errors).toEqual([])
}, 30_000)

test("a box that is crowded from the start puts the notes below at once, and unmount stops observing", async () => {
  const { call } = check
  const base = await call("counts")
  await call("mount", 200)
  await below("true")
  await call("unmount")
  expect(await call("counts")).toEqual(base)
  // A resize after unmount reaches no observer.
  const renders = await call<number>("renders")
  await call("resize", 500)
  await check.page.waitForTimeout(100)
  expect(await call<number>("renders")).toBe(renders)
  expect(check.errors).toEqual([])
}, 30_000)

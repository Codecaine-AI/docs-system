// The browser check of InlineComposer.ts: the FocusComposerInput mount focuses the note on
// mount, with the caret after a prefilled note, so typing appends and Enter queues it.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"
import { InlineComposerEvents } from "./InlineComposer"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "InlineComposer.page.ts") })
}, 60_000)
afterAll(() => check?.close())
beforeEach(() => check.reload())

type Caret = { focused: boolean; start: number; end: number; length: number }

test("a prefilled note takes focus with the caret at its end, typing appends, and Enter queues it", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount", "Tighten")
  expect(await eventually(() => call<Caret>("caret"), (caret) => caret.focused)).toEqual({ focused: true, start: 7, end: 7, length: 7 })

  await page.keyboard.type(" this")
  await page.keyboard.press("Enter")
  await eventually(() => call<Array<unknown>>("emitted"), (emitted) => emitted.length === 1)
  expect(await call("emitted")).toEqual([InlineComposerEvents.RequestedSubmit({ body: "Tighten this", disposition: "batch" })])
  // Enter queued the note and added no line.
  expect(await page.locator("textarea").inputValue()).toBe("Tighten this")

  await call("unmount")
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

test("an empty composer takes focus at the start", async () => {
  await check.call("mount")
  expect(await eventually(() => check.call<Caret>("caret"), (caret) => caret.focused)).toEqual({ focused: true, start: 0, end: 0, length: 0 })
  await check.call("unmount")
  expect(check.errors).toEqual([])
}, 30_000)

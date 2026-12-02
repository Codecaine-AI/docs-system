// The browser check of the read block (StructuredTableDocsBlock.ts): the
// MeasureTableOverflow Mount marks a frame that scrolls, and unmount leaves nothing.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test"
import { eventually, type BrowserCheck } from "../../effect-ui/testing/browser-check"
import { openStructuredTableCheck } from "./__browser__/check"
import "./StructuredTableDocsBlock"

let check: BrowserCheck
beforeAll(async () => {
  check = await openStructuredTableCheck()
}, 60_000)
afterAll(() => check?.close())
afterEach(() => expect(check.errors).toEqual([]))

const wide = Array.from({ length: 12 }, (_, index) => `Column number ${index}`)

test("a frame narrower than its table carries data-table-overflow, a wide one does not", async () => {
  const base = await check.call<{ nodes: number }>("counts")
  await check.call("mountBlock", wide, [wide], 300)
  const frame = check.page.locator("#block section > div")
  await eventually(() => frame.getAttribute("data-table-overflow"), (value) => value === "")
  await check.call("unmountBlock")

  await check.call("mountBlock", ["A", "B"], [["x", "y"]], 900)
  await check.page.waitForTimeout(100)
  expect(await frame.getAttribute("data-table-overflow")).toBeNull()
  await check.call("unmountBlock")
  expect((await check.call<{ nodes: number }>("counts")).nodes).toBe(base.nodes)
}, 30_000)

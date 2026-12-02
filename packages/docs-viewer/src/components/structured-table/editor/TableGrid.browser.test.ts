// The browser check of TableGrid (TableGrid.ts): the AttachCellEditors Mount on a
// real editor's table, in Chromium. Cells mount their editors lazily, edits
// commit to the document, and the editors go with the table.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test"
import type { Page } from "playwright"
import { eventually, hasCount, type BrowserCheck } from "../../../effect-ui/testing/browser-check"
import { openStructuredTableCheck } from "../__browser__/check"
import "./TableGrid"

let check: BrowserCheck
let page: Page
type Counts = { nodes: number; fibers: number }
const counts = () => check.call<Counts>("counts")

beforeAll(async () => {
  check = await openStructuredTableCheck()
  page = check.page
}, 60_000)
afterAll(() => check?.close())
beforeEach(async () => {
  check.errors.length = 0
  await check.reload()
})
afterEach(() => expect(check.errors).toEqual([]))

test("a typed cell commits, Tab moves the caret, and only the focused cell holds an editor", async () => {
  const base = await counts()
  await check.call("mount", ["A", "B"], [["x", "y"], ["z", "w"]])
  const cells = page.locator('table [role="textbox"]')
  await hasCount(cells, 6)
  await hasCount(page.locator("table .ProseMirror"), 0)

  await cells.nth(2).click()
  await hasCount(page.locator("table .ProseMirror"), 1)
  const started = Date.now()
  await page.keyboard.press("End")
  await page.keyboard.type("!")
  await eventually(() => cells.nth(2).textContent(), (text) => text === "x!")
  const keyMs = Date.now() - started
  await page.keyboard.press("Tab")
  await eventually(() => check.call<string | null>("activeLabel"), (label) => label === "Row 1, column 2")
  await eventually(() => check.call<unknown[][]>("rows"), (rows) => rows[0]?.[0] === "x!")
  console.log(`[structured-table] cell keystroke to text: ${keyMs} ms`)

  // The blurred cell goes idle once the pointer leaves it; the document keeps its text.
  await page.mouse.move(5, 5)
  await eventually(() => page.locator("table .ProseMirror").count(), (count) => count === 1, 5000)
  expect(await cells.nth(2).textContent()).toBe("x!")

  await check.call("destroy")
  await eventually(counts, (now) => now.nodes === base.nodes && now.fibers === base.fibers)
}, 30_000)

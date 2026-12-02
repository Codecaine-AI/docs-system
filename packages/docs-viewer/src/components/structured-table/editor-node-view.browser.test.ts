// The browser check of the structured-table node view (editor-node-view.ts): the
// TrackTableFurniture and PlaceHandleMenu Mounts in a real editor, in Chromium.
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from "bun:test"
import type { Page } from "playwright"
import { eventually, hasCount, type BrowserCheck } from "../../effect-ui/testing/browser-check"
import { openStructuredTableCheck } from "./__browser__/check"
import "./editor-node-view"

let check: BrowserCheck
let page: Page
type Counts = { nodes: number; listeners: unknown; timers: number; fibers: number; cursor: string }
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

const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!

test("a column drag reorders in one write, the menu opens and closes, and destroy leaves nothing", async () => {
  const base = await counts()
  await check.call("mount", ["Stage", "Owner", "Status"], [["Alpha", "ford", "done"], ["Beta", "ana", "open"]])
  await hasCount(page.locator("table"), 1)

  // Hover the first header: its pill shows above it.
  const th = await box("thead th")
  await page.mouse.move(th.x + 10, th.y + th.height / 2)
  await hasCount(page.locator("[data-table-column-handle]"), 1)

  // Drag the pill past the next column's center: a live indicator, then one move on release.
  const pill = await box("[data-table-column-handle]")
  await page.mouse.move(pill.x + pill.width / 2, pill.y + pill.height / 2)
  await page.mouse.down()
  const second = await box("thead th:nth-child(2)")
  // Pointer move to drop-indicator update, per move, as the user sees it.
  const latencies: number[] = []
  for (let step = 1; step <= 20; step++) {
    const x = pill.x + pill.width / 2 + step * (second.width / 24)
    const started = Date.now()
    await page.mouse.move(x, pill.y + pill.height / 2)
    await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => resolve(null))))
    latencies.push(Date.now() - started)
  }
  await hasCount(page.locator("[data-table-drop-indicator]"), 1)
  await hasCount(page.locator("[data-table-drag-preview]"), 1)
  // In the page: a pointer move to the drag preview's new position in the DOM, before the next frame.
  const inPage = await page.evaluate(async (from: { x: number; y: number }) => {
    const preview = () => document.querySelector<HTMLElement>("[data-table-drag-preview]")!
    const times: number[] = []
    for (let step = 0; step < 30; step++) {
      const before = preview().style.left
      const started = performance.now()
      document.dispatchEvent(new MouseEvent("mousemove", { clientX: from.x + (step % 2 ? 3 : -3), clientY: from.y, bubbles: true }))
      while (preview().style.left === before) {
        await new Promise((resolve) => {
          const channel = new MessageChannel()
          channel.port1.onmessage = resolve
          channel.port2.postMessage(0)
        })
      }
      times.push(performance.now() - started)
    }
    return times.sort((a, b) => a - b)
  }, { x: pill.x + pill.width / 2 + 20 * (second.width / 24), y: pill.y + pill.height / 2 })
  console.log(`[structured-table] drag move to DOM in page: median ${inPage[15]!.toFixed(2)} ms, max ${inPage[29]!.toFixed(2)} ms`)
  expect((await counts()).cursor).toBe("grabbing")
  await page.mouse.up()
  await eventually(() => check.call<string[]>("columns"), (columns) => columns[0] === "Owner")
  expect(await check.call("columns")).toEqual(["Owner", "Stage", "Status"])
  expect(await check.call("rows")).toEqual([["ford", "Alpha", "done"], ["ana", "Beta", "open"]])
  await hasCount(page.locator("[data-table-drop-indicator]"), 0)
  expect((await counts()).cursor).toBe("")
  latencies.sort((a, b) => a - b)
  console.log(`[structured-table] drag move to painted frame: median ${latencies[10]} ms, max ${latencies[19]} ms`)

  // A click on the pill opens its menu (the pointer comes back over the column first)
  await page.mouse.move(th.x + 10, th.y + th.height / 2)
  await hasCount(page.locator("[data-table-column-handle]"), 1)
  // A click on the pill opens its menu, placed below the pill; Escape closes it and the editor holds focus.
  const pillNow = await box("[data-table-column-handle]")
  await page.mouse.click(pillNow.x + pillNow.width / 2, pillNow.y + pillNow.height / 2)
  await hasCount(page.locator("[data-table-handle-menu]"), 1)
  await eventually(async () => (await box("[data-table-handle-menu]")).y, (y) => y > pillNow.y)
  expect(await page.locator("[data-structured-table-surface]").getAttribute("data-table-selection")).toBe("active")
  await page.keyboard.press("Escape")
  await hasCount(page.locator("[data-table-handle-menu]"), 0)
  await eventually(() => check.call<boolean>("editorHasFocus"), (focused) => focused)

  // The move is one undo step.
  await check.call("undo")
  await eventually(() => check.call<string[]>("columns"), (columns) => columns[0] === "Stage")

  await check.call("destroy")
  await eventually(counts, (now) => now.nodes === base.nodes && now.fibers === base.fibers)
  expect(await counts()).toEqual(base)
}, 30_000)

test("the add bar appends a column and moves the caret into its header", async () => {
  await check.call("mount", ["A", "B"], [["x", "y"]])
  await hasCount(page.locator("[data-table-add-column]"), 1)
  await page.locator("[data-table-add-column]").click()
  await eventually(() => check.call<string[]>("columns"), (columns) => columns.length === 3)
  await eventually(() => check.call<string | null>("activeLabel"), (label) => label === "Column 3 header")
  await hasCount(page.locator("[data-table-birth-flash]"), 1)
  await check.call("destroy")
}, 30_000)

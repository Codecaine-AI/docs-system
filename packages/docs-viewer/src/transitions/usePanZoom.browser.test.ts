// The browser check of usePanZoom.ts: the TrackPanZoom mount fits on enable, zooms toward the
// cursor on the wheel, pans on a mouse drag, coalesces a gesture into one render a frame, and
// removes every listener when disabled and on unmount. Keys and buttons go through the parts.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, hasText, openBrowserCheck, type BrowserCheck } from "../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "usePanZoom.page.ts") })
}, 60_000)
afterAll(() => check?.close())

const parse = (transform: string) => {
  const match = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(transform)
  if (!match) throw new Error(`no transform: ${transform}`)
  return { x: Number(match[1]), y: Number(match[2]), zoom: Number(match[3]) }
}

test("wheel zooms toward the cursor and a mouse drag pans, then nothing is left behind", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount", true)
  const transform = () => call<string>("transform")
  // 600x400 viewport, 400x200 content, 24px padding: fit zoom 1.38, centered.
  await eventually(transform, (now) => now.includes("scale(1.38)"))
  expect(parse(await transform())).toEqual({ x: 24, y: 62, zoom: 1.38 })
  await hasText(page.locator("output"), "100%")

  const viewport = page.locator("[data-testid='viewport']")
  const box = (await viewport.boundingBox())!
  // The content point under the cursor stays put while the wheel zooms in.
  const cursor = { x: box.x + 300, y: box.y + 200 }
  const before = parse(await transform())
  const contentPoint = { x: (300 - before.x) / before.zoom, y: (200 - before.y) / before.zoom }
  await page.mouse.move(cursor.x, cursor.y)
  await page.mouse.wheel(0, -100)
  await eventually(transform, (now) => parse(now).zoom > before.zoom)
  const zoomed = parse(await transform())
  expect(zoomed.zoom).toBeCloseTo(before.zoom * Math.exp(0.3), 3)
  expect(zoomed.x + contentPoint.x * zoomed.zoom).toBeCloseTo(300, 1)
  expect(zoomed.y + contentPoint.y * zoomed.zoom).toBeCloseTo(200, 1)
  // The wheel never scrolls the page.
  expect(await page.evaluate(() => window.scrollY)).toBe(0)

  // A left-button drag pans by the pointer's travel.
  await page.mouse.move(cursor.x, cursor.y)
  await page.mouse.down()
  await eventually(() => viewport.getAttribute("data-panning"), (now) => now === "true")
  await page.mouse.move(cursor.x + 40, cursor.y - 25, { steps: 5 })
  await page.mouse.up()
  await eventually(() => viewport.getAttribute("data-panning"), (now) => now === null)
  const panned = parse(await transform())
  expect(panned.x).toBeCloseTo(zoomed.x + 40, 1)
  expect(panned.y).toBeCloseTo(zoomed.y - 25, 1)

  // Keys pan and zoom on the focused viewport; the buttons zoom and fit.
  await viewport.focus()
  await page.keyboard.press("ArrowLeft")
  await eventually(transform, (now) => Math.abs(parse(now).x - (panned.x + 48)) < 0.01)
  await page.getByRole("button", { name: "Fit" }).click()
  await hasText(page.locator("output"), "100%")
  await page.getByRole("button", { name: "Zoom in" }).click()
  await hasText(page.locator("output"), "125%")

  // Disabled: no wheel listener, so the page handles the wheel again.
  await call("set", false)
  const disabled = await transform()
  await page.mouse.move(cursor.x, cursor.y)
  await page.mouse.wheel(0, -100)
  await page.waitForTimeout(100)
  expect(await transform()).toBe(disabled)

  await call("unmount")
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

test("a burst of pointer moves in one frame renders once, not once per move", async () => {
  const { call } = check
  await check.reload()
  await call("mount", true)
  await eventually(() => call<string>("transform"), (now) => now.includes("scale(1.38)"))
  const writes = await call<number>("burst", 50)
  expect(writes).toBeGreaterThan(0)
  expect(writes).toBeLessThanOrEqual(2)
  expect(parse(await call<string>("transform")).x).toBeCloseTo(24 + 50, 1)
  await call("unmount")
  expect(check.errors).toEqual([])
}, 30_000)

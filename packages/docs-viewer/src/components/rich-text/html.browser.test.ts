// The browser check of the HTML block (html.ts) in Chromium: the frame bridge
// measures the artifact, the inline area caps at min(600px, 70vh) and scrolls,
// Expand fixes the same dialog and iframe over the page with the motion and
// a scroll lock, zoom steps, Escape and the frame's Escape close it with focus
// back on Expand and the inline scroll restored, and unmount leaves nothing.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/blocks.page.ts") })
}, 60_000)
afterAll(() => check?.close())

test("the HTML block measures, expands, zooms and closes, and leaves nothing after unmount", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount", "html")
  const frame = page.locator("iframe[data-docs-html-frame]")
  const area = page.locator("[data-docs-html-area]")
  const dialog = page.locator("figure[data-docs-block-type='html'] dialog")
  const style = (locator: typeof frame, name: "height" | "overflowY" | "transform") =>
    locator.evaluate((element, name) => (element as HTMLElement).style[name], name)

  // The bridge inside the opaque frame reports the artifact's height.
  await eventually(() => style(frame, "height"), (height) => height === "1600px")
  const cap = await page.evaluate(() => Math.min(600, window.innerHeight * 0.7))
  await eventually(async () => parseFloat(await style(area, "height")), (height) => Math.abs(height - cap) < 1)
  expect(await style(area, "overflowY")).toBe("auto")
  expect(await frame.getAttribute("scrolling")).toBe("no")
  await area.evaluate((element) => (element.scrollTop = 300))

  const expand = page.getByRole("button", { name: "Expand HTML content" })
  await frame.evaluate((element) => ((element as unknown as { __mark: string }).__mark = "same"))
  await expand.click()
  await eventually(() => dialog.getAttribute("role"), (role) => role === "dialog")
  expect(await dialog.evaluate((element) => (element as HTMLDialogElement).open)).toBe(true)
  expect(await dialog.getAttribute("data-docs-viewer")).toBe("")
  expect(await call<{ bodyOverflow: string }>("counts").then((counts) => counts.bodyOverflow)).toBe("hidden")
  await page.getByRole("button", { name: "100%" }).click()
  const level = page.locator("output[aria-label='Zoom level']")
  await eventually(() => level.textContent(), (text) => text === "100%")
  await page.getByRole("button", { name: "Zoom out" }).click()
  await eventually(() => level.textContent(), (text) => text === "80%")
  await page.getByRole("button", { name: "Fit" }).click()
  await eventually(() => level.textContent(), (text) => text !== "80%")
  // The iframe never moved or reloaded.
  expect(await frame.evaluate((element) => (element as unknown as { __mark?: string }).__mark)).toBe("same")

  // Escape anywhere on the page closes it, through the close motion.
  await page.keyboard.press("Escape")
  await eventually(() => dialog.getAttribute("role"), (role) => role === "group")
  expect(await dialog.evaluate((element) => (element as HTMLDialogElement).open)).toBe(false)
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Expand HTML content")
  expect(await call<{ bodyOverflow: string }>("counts").then((counts) => counts.bodyOverflow)).toBe("")
  await eventually(() => area.evaluate((element) => element.scrollTop), (top) => top === 300)

  // An Escape pressed inside the artifact closes it too, through the bridge.
  await expand.click()
  await eventually(() => dialog.getAttribute("role"), (role) => role === "dialog")
  await frame.click()
  await page.keyboard.press("Escape")
  await eventually(() => dialog.getAttribute("role"), (role) => role === "group")

  await call("unmount")
  await eventually(() => call<{ fibers: number }>("counts"), (counts) => counts.fibers === 0)
  // The restore window's timer has run out by now, or never started.
  expect(await eventually(() => call("counts"), (counts) => JSON.stringify(counts) === JSON.stringify(base))).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

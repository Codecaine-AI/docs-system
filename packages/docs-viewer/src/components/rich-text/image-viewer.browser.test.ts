// The browser check of the image viewer (image-viewer.ts) in Chromium: the image
// block's picture button and the grid's images open the non-modal viewer, it
// fits the image, the wheel zooms toward the cursor, a drag pans, the keys
// pan and zoom, Escape closes it through the motion with focus back on the
// trigger that opened it, and unmount leaves nothing behind.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  // The viewer's own stylesheet: the dialog fills the window and the viewport takes the rest.
  const css = readFileSync(join(import.meta.dir, "../../styles/image-viewer.css"), "utf8")
  check = await openBrowserCheck({
    page: join(import.meta.dir, "__browser__/blocks.page.ts"),
    css: css + "#root { width: 640px; height: 720px; transform: translateZ(0); }",
  })
}, 60_000)
afterAll(() => check?.close())

test("the viewer opens, pans and zooms, closes back to its trigger, and leaves nothing", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount", "image")
  const viewer = page.locator("dialog.docs-image-dialog")
  const level = viewer.locator("output[aria-label='Zoom level']")
  const image = viewer.locator("img.docs-image-expanded")
  const transform = () => image.evaluate((element) => (element as HTMLElement).style.transform)
  const activeLabel = () => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null)

  const preview = page.locator("figure[data-block-id='image'] button[data-docs-image-expand]")
  const hint = preview.locator(".docs-image-expand-hint")
  const opacity = () => hint.evaluate((element) => getComputedStyle(element).opacity)
  await page.mouse.move(1000, 700)
  await eventually(opacity, (value) => value === "0")
  await preview.hover()
  await eventually(opacity, (value) => value === "1")
  await preview.locator("img").click()
  await eventually(() => viewer.count(), (count) => count === 1)
  expect(await viewer.evaluate((element) => (element as HTMLDialogElement).open)).toBe(true)
  expect(await viewer.getAttribute("aria-label")).toBe("Blue box image viewer")
  // A host transform must not limit the full-screen viewer to the host's bounds.
  const size = page.viewportSize()!
  await eventually(() => viewer.boundingBox(), (bounds) =>
    bounds?.x === 0 && bounds.y === 0 && bounds.width === size.width && bounds.height === size.height)
  await eventually(() => image.evaluate((element) => (element as HTMLElement).style.width), (width) => width === "800px")
  expect(await level.textContent()).toBe("100%")
  expect(await call<{ bodyOverflow: string }>("counts").then((counts) => counts.bodyOverflow)).toBe("hidden")

  // The wheel zooms toward the cursor; the page does not scroll.
  const viewport = viewer.locator(".docs-image-viewport")
  const box = (await viewport.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, -100)
  await eventually(() => level.textContent(), (text) => text !== "100%")
  // A drag pans.
  const before = await transform()
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 + 30, { steps: 4 })
  await eventually(() => viewport.getAttribute("data-panning"), (value) => value === "true")
  await page.mouse.up()
  await eventually(() => viewport.getAttribute("data-panning"), (value) => value === null)
  expect(await transform()).not.toBe(before)
  // The keys: 0 fits, + zooms in, arrows pan.
  await viewport.focus()
  await page.keyboard.press("0")
  await eventually(() => level.textContent(), (text) => text === "100%")
  await page.keyboard.press("+")
  await eventually(() => level.textContent(), (text) => text === "125%")
  const zoomed = await transform()
  await page.keyboard.press("ArrowLeft")
  await eventually(transform, (value) => value !== zoomed)

  // Escape closes it through the motion, and focus goes back to the picture.
  await page.keyboard.press("Escape")
  await eventually(() => viewer.count(), (count) => count === 0)
  expect(await activeLabel()).toBe("Open Blue box in full-screen viewer")
  expect(await preview.evaluate((element) => document.activeElement === element)).toBe(true)
  expect(await call<{ bodyOverflow: string }>("counts").then((counts) => counts.bodyOverflow)).toBe("")

  // The native picture button supports both keyboard activation keys.
  await page.mouse.move(1000, 700)
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Tab")
  await eventually(opacity, (value) => value === "1")
  await page.keyboard.press("Enter")
  await eventually(() => viewer.count(), (count) => count === 1)
  await viewer.getByRole("button", { name: "Close image viewer" }).click()
  await eventually(() => viewer.count(), (count) => count === 0)
  expect(await page.evaluate(() => document.activeElement?.classList.contains("docs-image-expand-trigger"))).toBe(true)

  // A grid image opens its own viewer.
  const gridPreview = page.locator(".docs-image-grid button.docs-image-expand-trigger").nth(1)
  await gridPreview.press("Space")
  await eventually(() => viewer.count(), (count) => count === 1)
  expect(await viewer.getAttribute("aria-label")).toBe("Green image viewer")
  await page.keyboard.press("Escape")
  await eventually(() => viewer.count(), (count) => count === 0)

  expect(await gridPreview.evaluate((element) => document.activeElement === element)).toBe(true)

  await call("unmount")
  await eventually(() => call<{ fibers: number }>("counts"), (counts) => counts.fibers === 0)
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

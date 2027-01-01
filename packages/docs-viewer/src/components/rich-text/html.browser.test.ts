// The browser check of the HTML block (html.ts) in Chromium: the frame bridge
// measures the artifact, the inline area caps at min(600px, 70vh) and scrolls,
// Expand fixes the same dialog and iframe over the page with the motion and
// a scroll lock, zoom steps, Escape and the frame's Escape close it with focus
// back on Expand and the inline scroll restored, and unmount leaves nothing.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  const tokens = readFileSync(new URL(import.meta.resolve("@codecaine-ai/design-system/tokens.css")), "utf8")
  const styles = readFileSync(join(import.meta.dir, "../../styles/rich-text.css"), "utf8")
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/blocks.page.ts"), css: tokens + styles })
}, 60_000)
afterAll(() => check?.close())

test("the HTML block measures, expands, zooms and closes, and leaves nothing after unmount", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount", "html")
  const frame = page.locator("iframe[data-docs-html-frame]")
  const area = page.locator("[data-docs-html-area]")
  const dialog = page.locator("[data-docs-block-type='html'] > figure dialog")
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
  const opacity = () => expand.evaluate((button) => getComputedStyle(button).opacity)
  await page.mouse.move(1000, 700)
  await eventually(opacity, (value) => value === "0")
  expect(await page.locator("figure").textContent()).toBe("Tall")
  expect(await frame.getAttribute("title")).toBe("Tall")
  const inlineBox = (await area.boundingBox())!
  await page.mouse.move(inlineBox.x + 10, inlineBox.y + 10)
  await eventually(opacity, (value) => value === "1")
  expect((await expand.boundingBox())!.x).toBeGreaterThanOrEqual(inlineBox.x + inlineBox.width)
  expect(await area.boundingBox()).toEqual(inlineBox)
  await page.mouse.move(1000, 700)
  await eventually(opacity, (value) => value === "0")
  await page.keyboard.press("Tab")
  await eventually(opacity, (value) => value === "1")
  expect(await expand.evaluate((button) => button === document.activeElement)).toBe(true)
  await frame.evaluate((element) => ((element as unknown as { __mark: string }).__mark = "same"))
  await page.keyboard.press("Enter")
  await eventually(() => dialog.getAttribute("role"), (role) => role === "dialog")
  expect(await dialog.evaluate((element) => (element as HTMLDialogElement).open)).toBe(true)
  expect(await dialog.getAttribute("data-docs-viewer")).toBe("")
  expect(await call<{ bodyOverflow: string }>("counts").then((counts) => counts.bodyOverflow)).toBe("hidden")
  await page.getByRole("button", { name: "100%" }).click()
  const level = page.locator("output[aria-label='Zoom level']")
  await eventually(() => level.textContent(), (text) => text === "100%")
  await page.getByRole("button", { name: "Zoom out" }).click()
  await eventually(() => level.textContent(), (text) => text === "80%")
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
  await page.keyboard.press("Space")
  await eventually(() => dialog.getAttribute("role"), (role) => role === "dialog")
  await eventually(() => level.textContent(), (text) => text === "80%")
  await page.getByRole("button", { name: "Fit" }).click()
  await eventually(() => level.textContent(), (text) => text !== "80%")
  await frame.click()
  await page.keyboard.press("Escape")
  await eventually(() => dialog.getAttribute("role"), (role) => role === "group")

  await call("unmount")
  await eventually(() => call<{ fibers: number }>("counts"), (counts) => counts.fibers === 0)
  // The restore window's timer has run out by now, or never started.
  expect(await eventually(() => call("counts"), (counts) => JSON.stringify(counts) === JSON.stringify(base))).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

test("touch readers can tap Expand in the margin on a narrow dark page without hovering", async () => {
  const touch = await check.page.context().browser()!.newPage({ hasTouch: true, viewport: { width: 360, height: 640 } })
  try {
    await touch.goto(check.page.url())
    // Let the desktop fixture's fixed-width column shrink to the touch viewport.
    await touch.addStyleTag({ content: "#root > div { max-width: 100% }" })
    await touch.evaluate(async () => {
      document.documentElement.dataset.theme = "dark"
      await (globalThis as unknown as { __t: { mount: (kind: string) => Promise<void> } }).__t.mount("html")
    })
    const expand = touch.getByRole("button", { name: "Expand HTML content" })
    const area = touch.locator("[data-docs-html-area]")
    const target = (await expand.boundingBox())!
    const drawing = (await area.boundingBox())!
    expect(await expand.evaluate((button) => getComputedStyle(button).opacity)).toBe("1")
    expect(target.width).toBeGreaterThanOrEqual(44)
    expect(target.height).toBeGreaterThanOrEqual(44)
    expect(target.x).toBeGreaterThanOrEqual(drawing.x + drawing.width)
    expect(target.x + target.width).toBeLessThanOrEqual(touch.viewportSize()!.width)
    await expand.tap()
    const buttons = touch.locator("[data-docs-viewer] button")
    await eventually(() => buttons.count(), (count) => count === 5)
    for (const button of await buttons.all()) {
      // Measure the tap target after the viewer has scaled up from its inline bounds.
      const box = (await eventually(() => button.boundingBox(), rect => !!rect && rect.width >= 44 && rect.height >= 44))!
      expect(box.height).toBeGreaterThanOrEqual(44)
      expect(box.width).toBeGreaterThanOrEqual(44)
    }
    await touch.getByRole("button", { name: "Close HTML viewer" }).tap()
    await eventually(() => expand.evaluate((button) => button === document.activeElement), Boolean)
  } finally {
    await touch.close()
  }
}, 30_000)

test("a slide scales the HTML drawing exactly once at narrow and wide widths", async () => {
  const { page, call } = check
  for (const scale of [1.5, 0.5]) {
    const style = await page.addStyleTag({ content: `iframe { border: 0 } #root { transform-origin: top left; transform: scale(${scale}) }` })
    try {
      await call("mount", "html")
      const frame = page.locator("iframe[data-docs-html-frame]")
      await eventually(() => frame.getAttribute("scrolling"), (value) => value === "no")
      const edges = () => frame.evaluate((element) => {
        const drawing = element.getBoundingClientRect()
        const slot = element.closest("[data-docs-html-area]")!.getBoundingClientRect()
        return Math.max(Math.abs(drawing.left - slot.left), Math.abs(drawing.right - slot.right))
      })
      expect(await eventually(edges, (delta) => delta < 1)).toBeLessThan(1)
    } finally {
      await call("unmount")
      await style.evaluate((element) => { element.parentNode?.removeChild(element) })
    }
  }
}, 30_000)

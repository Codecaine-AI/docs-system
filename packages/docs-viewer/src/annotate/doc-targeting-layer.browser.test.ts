// The browser check of doc-targeting-layer.ts: the TrackDocTargets mount hovers and picks blocks
// and captures text selections, PlaceDocTargetOverlay sits the overlays on their target,
// PlaceDocTargetPopup places and dismisses the toolbar and the popover, the annotation marks
// wrap their quote, and unmount leaves no listener, node or mark behind.
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, hasCount, hasText, openBrowserCheck, type BrowserCheck } from "../effect-ui/testing/browser-check"

type Rect = { top: number; left: number; width: number; height: number }

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({
    page: join(import.meta.dir, "doc-targeting-layer.page.ts"),
    // This page runs without Tailwind. The overlay must let clicks reach the paragraph.
    css: "body{margin:0;font:16px/1.5 sans-serif} .target-root{position:relative;padding:40px} p{margin:0 0 24px} .fixed{position:fixed} .pointer-events-none{pointer-events:none}",
  })
}, 60_000)
afterAll(() => check?.close())
beforeEach(() => check.reload())

test("pinpoint: hover outlines the block with an overlay over it, a click opens the toolbar above it, Escape closes it", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount", "pinpoint")
  expect(await call("marks")).toEqual(["a marked phrase"])

  await page.locator("#first").hover()
  await eventually(() => call<Array<string>>("hovered"), (ids) => ids.join() === "first")
  await hasText(page.locator('[data-docs-target-overlay-label="hover"]'), "paragraph: First paragraph to target.")
  const target = (await call<Rect>("rect", "#first"))!
  const box = (await call<Rect>("rect", '[data-docs-target-overlay="hover"]'))!
  expect([box.top, box.left, box.width, box.height]).toEqual([target.top - 3, target.left - 3, target.width + 6, target.height + 6])
  const hit = await page.evaluate(
    ({ left, top, width, height }) => document.elementFromPoint(left + width / 2, top + height / 2)?.id,
    target,
  )
  expect(hit).toBe("first")

  // Moving to the other block moves the outline; leaving the container clears it.
  await page.locator("#second").hover()
  await eventually(() => call<Array<string>>("hovered"), (ids) => ids.join() === "second")
  await page.mouse.move(5, 500)
  await eventually(() => call<Array<string>>("hovered"), (ids) => ids.length === 0)
  await hasCount(page.locator('[data-docs-target-overlay="hover"]'), 0)

  await page.locator("#first").click()
  await hasCount(page.locator('[aria-label="Mark for deletion"]'), 1)
  await hasText(page.locator('[data-docs-target-overlay-label="selected"]'), "Paragraph")
  // The toolbar sits 48px above its target, at least 12px from the top.
  const toolbar = (await call<Rect>("rect", "div.fixed"))!
  expect(toolbar.top).toBe(Math.max(12, target.top - 48))
  expect(await call("emitted")).toEqual(["ChangedSelection"])

  await page.keyboard.press("Escape")
  await hasCount(page.locator('[aria-label="Mark for deletion"]'), 0)
  await hasCount(page.locator('[data-docs-target-overlay="selected"]'), 0)

  await call("unmount")
  expect(await call("marks")).toEqual([])
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

test("the change-request popover takes focus, an outside press closes it, and a submit sends the annotation", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount", "pinpoint")

  await page.locator("#first").click()
  await page.locator('[aria-label="Add annotation"]').click()
  await eventually(() => call("focused"), (tag) => tag === "TEXTAREA")
  // An outside press dismisses it and clears the ring.
  await page.mouse.click(5, 500)
  await hasCount(page.locator('[role="dialog"]'), 0)
  await hasCount(page.locator('[data-docs-target-overlay="selected"]'), 0)

  await page.locator("#second").click()
  await page.locator('[aria-label="Add annotation"]').click()
  await page.keyboard.type("Shorter, please.")
  await page.locator('[role="dialog"] button', { hasText: "Submit" }).click()
  await hasCount(page.locator('[role="dialog"]'), 0)
  expect(await call("emitted")).toEqual(["ChangedSelection", "ChangedSelection", "RequestedCreateAnnotation"])

  await call("unmount")
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

test("select mode: a text selection opens the toolbar, and closing it drops the selection", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount", "select")

  await call("selectText", "first")
  await page.locator("#first").dispatchEvent("mouseup")
  await hasCount(page.locator('[aria-label="Close annotation toolbar"]'), 1)
  expect(await call("emitted")).toEqual(["ChangedSelection"])

  await page.locator('[aria-label="Close annotation toolbar"]').click()
  await hasCount(page.locator('[aria-label="Close annotation toolbar"]'), 0)
  expect(await eventually(() => call("selectionText"), (text) => text === "")).toBe("")

  // A mode switch to pinpoint enables hover.
  await call("setMode", "pinpoint")
  await page.locator("#second").hover()
  await eventually(() => call<Array<string>>("hovered"), (ids) => ids.join() === "second")

  await call("unmount")
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

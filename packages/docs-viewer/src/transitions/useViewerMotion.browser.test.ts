// The browser check of useViewerMotion.ts: AnimateViewer grows the viewer out of its preview,
// shrinks it back on close and reports when the motion ends; ViewerEscape closes it; nothing
// is left running or listening afterwards.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, hasCount, openBrowserCheck, type BrowserCheck } from "../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "useViewerMotion.page.ts") })
}, 60_000)
afterAll(() => check?.close())

type Animations = { viewer: number; all: number }

test("the viewer grows out of the preview, and Escape or Close shrinks it back before it leaves", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount")
  const viewer = page.locator("[data-docs-viewer]")

  await page.locator("#preview").click()
  await hasCount(viewer, 1)
  // The open motion runs on the viewer (260ms).
  expect((await call<Animations>("animations")).viewer).toBe(1)
  await eventually(() => call<Animations>("animations"), (now) => now.all === 0)

  // Escape starts the close: the viewer shrinks, its chrome fades, then it leaves.
  await page.keyboard.press("Escape")
  await eventually(() => call<Animations>("animations"), (now) => now.viewer >= 1)
  expect(await viewer.count()).toBe(1)
  await hasCount(viewer, 0)
  expect((await call<Animations>("animations")).all).toBe(0)

  // Again with the Close button.
  await page.locator("#preview").click()
  await hasCount(viewer, 1)
  await page.getByRole("button", { name: "Close" }).click()
  await hasCount(viewer, 0)

  // Closed: Escape has no listener, and an unmount mid-open cancels the motion.
  await page.locator("#preview").click()
  await hasCount(viewer, 1)
  await call("unmount")
  expect((await call<Animations>("animations")).all).toBe(0)
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

test("with reduced motion the viewer opens and closes at once", async () => {
  const { page, call } = check
  await check.reload()
  await page.emulateMedia({ reducedMotion: "reduce" })
  await call("mount")
  await page.locator("#preview").click()
  await hasCount(page.locator("[data-docs-viewer]"), 1)
  expect((await call<Animations>("animations")).all).toBe(0)
  await page.keyboard.press("Escape")
  await hasCount(page.locator("[data-docs-viewer]"), 0)
  await call("unmount")
  await page.emulateMedia({ reducedMotion: "no-preference" })
  expect(check.errors).toEqual([])
}, 30_000)

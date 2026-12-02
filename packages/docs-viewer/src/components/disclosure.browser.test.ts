// The browser check of disclosure.ts: the SyncDisclosureExpanded mount mirrors a native
// <details> toggle onto its summary's aria-expanded, and leaves no listener behind.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "disclosure.page.ts") })
}, 60_000)
afterAll(() => check?.close())

test("the summary's aria-expanded follows the native toggle, and unmount removes the listener", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount")
  const summary = page.locator("details[data-disclosure] > summary")
  const expanded = (value: string) => eventually(() => summary.getAttribute("aria-expanded"), (now) => now === value)

  // Collapsed at first, with lucide's chevron.
  await expanded("false")
  expect(await summary.locator("svg[data-disclosure-chevron='true']").getAttribute("class")).toBe("lucide lucide-chevron-right")
  expect(await page.locator("[data-testid='body']").isVisible()).toBe(false)

  // A click and the keyboard both toggle the native disclosure.
  await summary.click()
  await expanded("true")
  expect(await page.locator("[data-testid='body']").isVisible()).toBe(true)
  await summary.focus()
  await page.keyboard.press("Enter")
  await expanded("false")

  await call("unmount")
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

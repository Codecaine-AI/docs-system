// The browser check of outline-spy.ts: TrackOutlineSpy follows the document scroller, a click
// on the outline selects at once and ScrollToOutlineSection lands the heading one line below
// the top, the end of the scroller selects the last section, and unmount removes the listener.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "outline-spy.page.ts") })
}, 60_000)
afterAll(() => check?.close())

test("the spy follows the scroller, a click scrolls to its section, and unmount leaves nothing", async () => {
  const { page, call } = check
  const active = (value: string) =>
    eventually(() => page.locator("[data-active]").getAttribute("data-active"), (now) => now === value)
  const current = (label: string) =>
    eventually(() => page.locator(`nav button[title='${label}']`).getAttribute("aria-current"), (now) => now === "location")

  const base = await call("counts")
  await call("mount")
  // The first section is active at the top.
  await active("intro")
  await current("Intro")

  // A heading is active once it is within two lines of the top.
  await call("scrollTo", 600 - 40)
  await active("install")
  await call("scrollTo", 600 - 60)
  await active("intro")

  // A click selects at once and smooth-scrolls the heading to one line below the top.
  await page.locator("nav button[title='Install']").click()
  await current("Install")
  await eventually(() => call<number>("scrollTop"), (top) => top === 600 - 24)
  await active("install")

  // The end of the scroller selects the last section, though its heading never reaches the top.
  await call("scrollTo", 1100 - 60)
  await active("install")
  await call("scrollTo", 1100)
  await active("usage")

  await call("unmount")
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

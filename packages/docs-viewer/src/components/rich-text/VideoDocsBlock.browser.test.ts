// The browser check of the video block (VideoDocsBlock.ts) in Chromium: a click on
// a provider's link card loads the privacy-friendly player in place, the
// FocusPlayer mount hands it focus, and unmount leaves nothing behind.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/blocks.page.ts") })
  // No third-party request leaves the check: the player's page is a stand-in.
  await check.page.route("https://www.youtube-nocookie.com/**", (route) =>
    route.fulfill({ status: 200, contentType: "text/html", body: "<p id='player'>Player</p>" }))
}, 60_000)
afterAll(() => check?.close())

test("Watch swaps the card for the focused player, and unmount leaves nothing", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount", "video")
  const card = page.locator("[data-video-link-card]")
  expect(await card.getAttribute("href")).toBe("https://www.youtube.com/watch?v=dQw4w9WgXcQ")
  await card.click()
  const player = page.locator("iframe[data-video-provider='youtube']")
  await eventually(() => player.count(), (count) => count === 1)
  expect(await player.getAttribute("src")).toBe("https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ")
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe("IFRAME")
  expect(await page.locator("figcaption").textContent()).toBe("A video.")
  // The click loaded the player in place: the page did not navigate.
  expect(page.url()).toStartWith("http://127.0.0.1:")
  expect(page.context().pages()).toHaveLength(1)

  await call("unmount")
  await eventually(() => call<{ fibers: number }>("counts"), (counts) => counts.fibers === 0)
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

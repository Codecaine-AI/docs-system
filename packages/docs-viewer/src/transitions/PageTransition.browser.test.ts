// The browser check of PageTransition.ts: the RunPageTransition mount fades the old page out
// and keeps it on screen (inert) until the new page is ready, then fades the new page in,
// and leaves no node or listener behind.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({
    page: join(import.meta.dir, "PageTransition.page.ts"),
    css: ".page{--docs-page-fade-out:200ms;--docs-page-fade-in:200ms}",
  })
}, 60_000)
afterAll(() => check?.close())

type Frame = { phase: string | null; text: string }

test("every frame of a navigation shows the old page until the new one is revealed", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount")
  const root = page.locator("[data-docs-page-transition]")
  const phase = (value: string) => eventually(() => root.getAttribute("data-docs-page-transition"), (now) => now === value)

  await call("record")
  await call("set", { pageKey: "B", ready: false })
  await phase("wait")
  // While B loads, the old page is still in the document, inert and hidden.
  expect(await root.getAttribute("inert")).toBe("")
  expect(await root.getAttribute("aria-busy")).toBe("true")
  expect(await root.textContent()).toBe("Page A")
  expect(await root.evaluate((node) => (node as HTMLElement).style.opacity)).toBe("0")

  await call("set", { pageKey: "B", ready: true })
  await phase("idle")
  const frames = await call<Array<Frame>>("stop")
  expect(await root.textContent()).toBe("Page B")
  expect(await root.getAttribute("inert")).toBeNull()
  expect(await page.locator("[data-testid='field']").getAttribute("aria-label")).toBe("Field B")

  // No painted frame before the reveal showed an empty page or page B.
  const reveal = frames.findIndex((frame) => frame.phase === "in")
  expect(reveal).toBeGreaterThan(0)
  for (const frame of frames.slice(0, reveal)) expect(frame.text).toBe("Page A")
  // The fade out ran for several frames (200ms), then the fade in.
  expect(frames.filter((frame) => frame.phase === "out").length).toBeGreaterThan(3)
  expect(frames.filter((frame) => frame.phase === "in").length).toBeGreaterThan(3)

  await call("unmount")
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

test("a quick return to the outgoing page goes back to idle with its page live", async () => {
  const { page, call } = check
  await check.reload()
  const base = await call("counts")
  await call("mount")
  const root = page.locator("[data-docs-page-transition]")
  await call("set", { pageKey: "B", ready: true })
  await call("set", { pageKey: "A", ready: true })
  await eventually(() => root.getAttribute("data-docs-page-transition"), (now) => now === "idle")
  expect(await root.textContent()).toBe("Page A")
  expect(await root.getAttribute("inert")).toBeNull()
  await page.locator("[data-testid='field']").fill("typed")
  expect(await page.locator("[data-testid='field']").inputValue()).toBe("typed")
  await call("unmount")
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

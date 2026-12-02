// The browser check of the React mount entry helper (react-mount.tsx): `useEffectUiMount`,
// `useReactSlots` and `ReactSlot`, in Chromium.
//
// It proves: the component mounts inside the element the React entry rendered, in the same
// task, with no wrapper element; it follows new props in place; its events reach the entry;
// React content in a slot keeps the entry's React context; and mount, update and unmount over
// 30 cycles leave no DOM node, event listener, timer or fiber behind.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, hasText, openBrowserCheck, type BrowserCheck } from "./testing/browser-check"

// `listeners.total` leaves out the listeners React keeps on removed slot elements, which are detached and collectable.
type Counts = { nodes: number; listeners: { total: number; connected: number }; detachedNotSlots: number; timers: number; fibers: number }

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/react-mount.page.tsx") })
}, 60_000)
afterAll(() => check?.close())

const counts = () => check.call<Counts>("counts")
// The tree's fibers end, and its timers clear, a moment after its Scope closes.
const settled = (base: Counts) =>
  eventually(counts, (now) => now.fibers === base.fibers && now.timers === base.timers && now.nodes === base.nodes)

test("an entry mounts, follows new props in place and unmounts with nothing left", async () => {
  const { page, call } = check
  // One mount first, so the baseline has what React and the Effect runtime keep for the page's life.
  await call("show", "light", [{ title: "Warm", rows: ["w"] }])
  await call("unmount")
  await page.waitForTimeout(100)
  const base = await counts()

  // The tree is in the document in the same task as the React render, inside the host element.
  expect(await call("showAndCount", "light", [{ title: "Alpha", rows: ["a", "b"] }, { title: "Beta", rows: ["c"] }])).toBe(2)
  const alpha = page.locator("section.board[data-board='Alpha']")
  expect(await alpha.evaluate((section) => [...section.children].map((child) => child.tagName))).toEqual(["H2", "SPAN", "BUTTON", "BUTTON"])
  // React content shows in its slot, with the entry's React context.
  await hasText(alpha.locator("[data-row='a'] [data-testid='badge']"), "light:a")
  expect(await alpha.locator("[data-row='a'] > [data-react-slot]").getAttribute("style")).toBe("display:contents")
  // The Subscription runs: the tree holds live fibers and a timer.
  await eventually(() => alpha.locator("[data-testid='ticks']").textContent().then(Number), (ticks) => ticks > 1)
  expect((await counts()).fibers).toBeGreaterThan(base.fibers)

  // New props update in place: the host element and the kept row stay, and a new context reaches the slot.
  await call("mark")
  await call("show", "dark", [{ title: "Alpha", rows: ["b", "z"] }, { title: "Beta", rows: ["c"] }])
  await hasText(alpha.locator("[data-row='z'] [data-testid='badge']"), "dark:z")
  await hasText(alpha.locator("[data-row='b'] [data-testid='badge']"), "dark:b")
  expect(await alpha.locator("[data-row]").count()).toBe(2)
  expect(await call("marked")).toBe("same")

  // An event of the component reaches the entry's onEmit.
  await alpha.locator("[data-row='z']").click()
  await eventually(() => call<Array<string>>("picked"), (picked) => picked.length === 1)
  expect(await call("picked")).toEqual(["z"])

  await call("unmount")
  expect(await settled(base)).toEqual(base)

  for (let i = 0; i < 30; i++) {
    await call("show", "light", [{ title: `One ${i}`, rows: ["a", "b"] }, { title: "Two", rows: [] }])
    await hasText(page.locator("section.board [data-testid='title']").first(), `One ${i}`)
    await call("show", "dark", [{ title: `One ${i}`, rows: ["b", "c", "d"] }, { title: "Two", rows: ["e"] }])
    await hasText(page.locator("section.board [data-row='d'] [data-testid='badge']"), "dark:d")
    await call("unmount")
  }
  expect(await settled(base)).toEqual(base)
  expect(check.errors).toEqual([])
}, 120_000)

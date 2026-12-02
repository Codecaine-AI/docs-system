// The browser check of GlassPanel.ts: the TrackGlassPanel mount enters on the first frame,
// caps the panel at its region and reports the width per tab, and MeasureGlassContent grows
// the edit panel to its content. Unmount leaves no listener or observer behind.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "GlassPanel.page.ts"), css: ":root{--docs-action-pane-width:480px}" })
}, 60_000)
afterAll(() => check?.close())

type Panel = { height: string; opacity: string; transform: string }

test("the panel enters, fits its content up to the region, takes 80% on the AI tab, and reports its width", async () => {
  const { call } = check
  const panel = (check: (now: Panel) => boolean) => eventually(() => call<Panel>("panel"), check)
  const base = await call("counts")
  await call("mount")

  // Entered on the first frame.
  await panel((now) => now.opacity === "1" && now.transform === "scale(1)")
  // Edit: the content (2 rows of 30px), the scroller's padding (none: the page has no Tailwind), the header and the 2px border.
  const header = await check.page.evaluate(() => document.querySelector("header")!.getBoundingClientRect().height)
  const twoRows = 2 * 30 + header + 2
  await panel((now) => now.height === `${twoRows}px`)
  // Two rows more grow it by 60px.
  await call("set", { rows: 4 })
  await panel((now) => Number.parseFloat(now.height) === twoRows + 60)
  // Many rows: capped at the region less the top inset and the bottom gap.
  await call("set", { rows: 40 })
  await panel((now) => now.height === `${500 - 12 - 12}px`)

  // AI: 80% of the region, and a region resize follows. A short region caps it at the region less the insets.
  await call("set", { tab: "ai" })
  await panel((now) => now.height === "400px")
  await call("set", { height: 1000 })
  await panel((now) => now.height === "800px")
  await call("set", { height: 100 })
  await panel((now) => now.height === `${100 - 24}px`)

  // The width on mount, then on each tab change: the edit width, then the AI pane's CSS width.
  await eventually(() => call<Array<number>>("widths"), (widths) => widths.length === 2)
  expect(await call("widths")).toEqual([300, 480])

  await call("unmount")
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

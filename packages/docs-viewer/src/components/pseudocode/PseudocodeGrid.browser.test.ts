// The browser check of PseudocodeGrid.ts: the PlacePseudoComments mount moves a comment that
// would wrap under its own line, moves every comment under its line when the rows are wider
// than the panel, measures again after a width change, and leaves no listener behind.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

// The design-system tokens the stylesheet reads, as the theme sets them.
const css = `:root { --ds-space-1: 4px; --ds-space-3: 12px; --ds-space-10: 40px; --ds-font-size-ui-xs: 12px; --ds-font-size-ui-lg: 15px; --ds-line-height-code: 21px; }
body { margin: 0; font: 16px monospace; } #root { width: 900px; }
${readFileSync(join(import.meta.dir, "../../styles/code.css"), "utf8")}`

type Placement = { notes: string | null; below: Array<boolean> }

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/grid.page.ts"), css })
}, 60_000)
afterAll(() => check?.close())
afterEach(() => check.reload())

const placement = () => check.call<Placement>("placement")
const TEXT = ["count = 0 // start", "add 1 to count // a reason that is long enough to wrap in a narrow comment column"].join("\n")

test("a comment that would wrap moves under its line, and only that one", async () => {
  const base = await check.call("counts")
  await check.call("setWidth", 900)
  await check.call("mount", TEXT)
  await eventually(placement, (now) => now.notes === null && now.below.length === 2 && now.below.every((below) => !below))
  await check.call("setWidth", 420)
  await eventually(placement, (now) => now.notes === null && now.below[0] === false && now.below[1] === true)
  await check.call("unmount")
  expect(await check.call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

test("rows wider than the panel move every comment under its line, and a wider panel puts them back", async () => {
  await check.call("setWidth", 120)
  await check.call("mount", TEXT)
  await eventually(placement, (now) => now.notes === "below")
  await check.call("setWidth", 900)
  await eventually(placement, (now) => now.notes === null && now.below.every((below) => !below))
  expect(check.errors).toEqual([])
}, 30_000)

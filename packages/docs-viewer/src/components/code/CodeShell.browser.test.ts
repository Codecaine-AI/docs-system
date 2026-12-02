// The browser check of CodeShell.ts: the ScrollToActiveRun mount scrolls the code body to the
// first line of a newly active pair, at the themed line height, and a hover never scrolls.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

// What the page's Tailwind classes would lay out: a short scroll body over 21px rows.
const css = `body { margin: 0; font: 13px monospace; }
[data-code-scroll] { height: 120px; overflow: auto; --docs-code-line-height: 21px; }
[data-code-content] { position: relative; }
[data-code-gutter-line], pre { line-height: 21px; }
[data-code-gutter-line] { height: 21px; }
pre { margin: 0; }`

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/shell.page.ts"), css })
}, 60_000)
afterAll(() => check?.close())

test("a sticky pair scrolls its first line into view, a hover does not, and unmount leaves nothing", async () => {
  const base = await check.call("counts")
  await check.call("mount")
  expect(await check.call("scrollTop")).toBe(0)

  // A hover lights the pair without scrolling.
  await check.call("setProps", { activeIndex: null, hoverIndex: 0 })
  await check.page.waitForTimeout(50)
  expect(await check.call("scrollTop")).toBe(0)

  // Activating it scrolls line 30 to the top, 8px under the edge: (30 - 1) * 21 - 8.
  await check.call("setProps", { activeIndex: 0, hoverIndex: 0 })
  await eventually(() => check.call<number>("scrollTop"), (top) => top === 601)

  // The same active pair again does not scroll back.
  await check.call("resetScroll")
  await check.call("setProps", { activeIndex: 0, hoverIndex: null })
  await check.page.waitForTimeout(50)
  expect(await check.call("scrollTop")).toBe(0)

  await check.call("unmount")
  expect(await check.call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

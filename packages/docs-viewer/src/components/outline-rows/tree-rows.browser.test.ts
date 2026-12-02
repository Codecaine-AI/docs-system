// The browser check of tree-rows.ts: the HighlightColorGroup mount washes the color group
// under the real pointer, innermost group first, clears it when the pointer leaves the tree,
// and removes its listeners on unmount.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/tree-rows.page.ts"), css: "body { margin: 24px; }" })
}, 60_000)
afterAll(() => check?.close())

test("the wash follows the pointer's color group and goes with the pointer", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount")
  const rows = page.locator(".docs-tree__row")
  const active = (expected: boolean[]) => eventually(() => call<boolean[]>("active"), (value) => JSON.stringify(value) === JSON.stringify(expected))

  await active([false, false, false, false, false])
  // Folders list first: a/, in/, y.ts, x.ts, b.ts.
  await rows.nth(3).hover()
  await active([true, false, false, true, false])
  await rows.nth(2).hover()
  await active([false, true, true, false, false])
  await page.mouse.move(2, 2)
  await active([false, false, false, false, false])

  await call("unmount")
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

import { expect, type Page, test } from "@playwright/test"
import { counts, t, watchErrors } from "./helpers.ts"

watchErrors()

// Inserts 100 nodes in one transaction and times it until all 100 labels show.
const time = (page: Page, name: string) =>
  page.evaluate(async (name) => {
    const t = (globalThis as any).__t
    const shown = () => document.querySelectorAll(`[data-type='${name}'] [data-testid='label']`).length === 100
    const start = performance.now()
    t.insertMany(100, name)
    while (!shown()) await new Promise((resolve) => setTimeout(resolve, 0))
    const ms = performance.now() - start
    t.removeAll(name)
    return ms
  }, name)

const median = (xs: Array<number>) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!

test("100 nodes start on one runtime per editor", async ({ page }) => {
  // Warm both paths once.
  await time(page, "plainCounter")
  await time(page, "effectCounter")
  const plain: Array<number> = []
  const effect: Array<number> = []
  for (let i = 0; i < 5; i++) {
    plain.push(await time(page, "plainCounter"))
    effect.push(await time(page, "effectCounter"))
  }
  const result = { plainMs: median(plain), effectMs: median(effect), plain, effect }
  console.log("100-node start", JSON.stringify(result))
  test.info().annotations.push({ type: "100-node start", description: JSON.stringify(result) })

  // One runtime for 600 node views: the editor's Layer was built once.
  expect(await t(page, "builds")).toBe(1)
  expect(result.effectMs).toBeLessThan(1000)

  await t(page, "allClosed")
  await expect.poll(async () => (await counts(page)).fibers.live).toBe(0)
  const after = await counts(page)
  expect(after.openScopes).toBe(0)
  expect(after.liveViews).toBe(0)
})

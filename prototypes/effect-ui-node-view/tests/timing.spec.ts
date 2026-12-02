import { expect, test } from "@playwright/test"
import { t, watchErrors } from "./helpers.ts"

watchErrors("/timing.html")

type Phases = { start: number; update: number; unmount: number }
const SIDES = ["reactTiming", "effectTiming", "plainTiming"] as const
// The machine's 1-minute load average. The tsconfig has no node types, so the module is typed here.
const loadavg = async () => ((await import("node:os" as string)) as { loadavg: () => Array<number> }).loadavg()[0]!
const median = (xs: Array<number>) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!

test("100-node start, update and unmount: ReactNodeViewRenderer, EffectUiNodeView and plain DOM", async ({ page }) => {
  test.setTimeout(120_000)
  await page.waitForFunction(() => (globalThis as any).__t.ready())
  const load = { before: await loadavg() }
  // One warm-up iteration per side.
  for (const side of SIDES) await t<Phases>(page, "phases", side)

  const runs: Record<string, Array<Phases>> = { reactTiming: [], effectTiming: [], plainTiming: [] }
  for (let i = 0; i < 5; i++) {
    // Alternate which side goes first.
    const order = i % 2 === 0 ? SIDES : ([...SIDES].reverse() as unknown as typeof SIDES)
    for (const side of order) runs[side]!.push(await t<Phases>(page, "phases", side))
  }
  const medians = Object.fromEntries(
    SIDES.map((side) => [side, {
      start: median(runs[side]!.map((r) => r.start)),
      update: median(runs[side]!.map((r) => r.update)),
      unmount: median(runs[side]!.map((r) => r.unmount))
    }])
  )
  const result = { load: { ...load, after: await loadavg() }, medians, runs }
  console.log("TIMING", JSON.stringify(result))

  // Every side cleaned up: no view, Scope or fiber is left.
  const counts = await t<any>(page, "counts")
  expect(counts.openScopes).toBe(0)
  expect(counts.reactLive).toBe(0)
  expect(counts.fibers.live).toBe(0)
})

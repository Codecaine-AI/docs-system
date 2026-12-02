// The 100-node timing of node views: ReactNodeViewRenderer (what docs-viewer used on main)
// against EffectUiNodeView, with a plain DOM node view as the floor. It is not part of
// `bun test packages/docs-viewer`, because a timing must run on a quiet machine. Run it by path:
//
//   bun test ./packages/docs-viewer/src/editor/views/__browser__/node-view-timing.bench.ts
//
// One React-hosted editor (useEditor) holds all three node types, with the same shape: a
// `label` attr shown in a span, and a button with its own count. Each phase uses 100 nodes:
// - start: one transaction inserts 100 nodes, and every label shows its text.
// - update: one transaction sets `label` on all 100 nodes, and every label shows the new text.
// - unmount: one transaction deletes all 100 nodes, and every view is destroyed. For React,
//   every node view's `destroy` has run. For Effect UI, every Mount Scope has closed.
// Each run is a fresh browser: 1 warm-up iteration per side, then 5 iterations with the side
// order alternated, and the median of the 5. The result is the median of the 3 run medians.
// The bar: Effect UI is within 10% or 1 ms of React on each phase.
import { expect, test } from "bun:test"
import { loadavg } from "node:os"
import { join } from "node:path"
import { eventually, openBrowserCheck } from "../../../effect-ui/testing/browser-check"

type Phases = { start: number; update: number; unmount: number }
const SIDES = ["reactTiming", "effectTiming", "plainTiming"] as const
type Side = typeof SIDES[number]
const PHASES = ["start", "update", "unmount"] as const
const median = (xs: ReadonlyArray<number>) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!

const run = async (production: boolean): Promise<Record<Side, Phases>> => {
  const check = await openBrowserCheck({ page: join(import.meta.dir, "timing.page.tsx"), production })
  try {
    await eventually(() => check.call<boolean>("ready"), (ready) => ready)
    // One warm-up iteration per side.
    for (const side of SIDES) await check.call<Phases>("phases", side)
    const runs: Record<Side, Array<Phases>> = { reactTiming: [], effectTiming: [], plainTiming: [] }
    for (let i = 0; i < 5; i++) {
      // Alternate which side goes first.
      const order = i % 2 === 0 ? SIDES : [...SIDES].reverse()
      for (const side of order) runs[side].push(await check.call<Phases>("phases", side))
    }
    // Every side cleaned up: no view, Scope or fiber is left.
    const counts = await eventually(
      () => check.call<{ openScopes: number; reactLive: number; fibers: { live: number } }>("counts"),
      (value) => value.fibers.live === 0,
    )
    expect(counts.openScopes).toBe(0)
    expect(counts.reactLive).toBe(0)
    expect(check.errors).toEqual([])
    const of = (side: Side): Phases => ({
      start: median(runs[side].map((r) => r.start)),
      update: median(runs[side].map((r) => r.update)),
      unmount: median(runs[side].map((r) => r.unmount)),
    })
    return { reactTiming: of("reactTiming"), effectTiming: of("effectTiming"), plainTiming: of("plainTiming") }
  } finally {
    await check.close()
  }
}

const report = async (production: boolean) => {
  const load = loadavg()[0]!
  const runs = [await run(production), await run(production), await run(production)]
  const cell = (side: Side, phase: keyof Phases) => median(runs.map((r) => r[side][phase]))
  const rows = PHASES.map((phase) => {
    const react = cell("reactTiming", phase)
    const effect = cell("effectTiming", phase)
    const within = effect <= react * 1.1 || effect - react <= 1
    return {
      phase,
      react: react.toFixed(1),
      effect: effect.toFixed(1),
      plain: cell("plainTiming", phase).toFixed(1),
      delta: `${(effect - react).toFixed(1)} ms`,
      bar: within ? "pass" : "FAIL",
      perRun: runs.map((r) => `${r.reactTiming[phase].toFixed(1)} / ${r.effectTiming[phase].toFixed(1)}`).join(", "),
    }
  })
  console.log(`\nTIMING ${production ? "production" : "development"} build, 100 nodes, ms (1-min load ${load.toFixed(2)})`)
  console.log("| Phase | ReactNodeViewRenderer | EffectUiNodeView | Plain DOM | Effect UI minus React | Bar | Per run, React / Effect UI |")
  console.log("|---|---|---|---|---|---|---|")
  for (const row of rows) {
    console.log(`| ${row.phase} | ${row.react} | ${row.effect} | ${row.plain} | ${row.delta} | ${row.bar} | ${row.perRun} |`)
  }
  return rows
}

test("100-node start, update and unmount: production build", async () => {
  const rows = await report(true)
  expect(rows.map((row) => row.bar)).toEqual(["pass", "pass", "pass"])
}, 300_000)

test("100-node start, update and unmount: development build", async () => {
  const rows = await report(false)
  expect(rows.map((row) => row.bar)).toEqual(["pass", "pass", "pass"])
}, 300_000)

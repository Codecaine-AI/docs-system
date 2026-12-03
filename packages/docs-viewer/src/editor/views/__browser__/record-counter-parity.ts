// Run this command with the archived Docs System checkout in an installed Core layout.
// TZ=UTC bun path/to/record-counter-parity.ts <baseline docs-system> <output.json>
import { resolve } from "node:path"
import { observeCounterParity } from "./counter-parity"
import type { openBrowserCheck } from "../../../effect-ui/testing/browser-check"

const SOURCE = "c201e729d614d5a83f4f1557981cc2750fad65f2"
const CLOCK = "2026-12-03T00:00:00.000Z"
const TIME_ZONE = "UTC"
const [checkout, output] = Bun.argv.slice(2)
if (!checkout || !output || Intl.DateTimeFormat().resolvedOptions().timeZone !== TIME_ZONE) {
  throw new Error("Usage: TZ=UTC bun record-counter-parity.ts <baseline docs-system> <output.json>")
}

const root = resolve(checkout)
const git = (...args: string[]) => {
  const result = Bun.spawnSync(["git", "-C", root, ...args])
  if (result.exitCode !== 0) throw new Error(result.stderr.toString())
  return result.stdout.toString().trim()
}
if (git("rev-parse", "HEAD") !== SOURCE || git("status", "--porcelain") !== "") {
  throw new Error(`The recorder requires a clean checkout of ${SOURCE}`)
}

const browserHarness = resolve(root, "packages/docs-viewer/src/effect-ui/testing/browser-check.ts")
const harness: { openBrowserCheck: typeof openBrowserCheck } = await import(browserHarness)
const check = await harness.openBrowserCheck({
  page: resolve(root, "packages/docs-viewer/src/editor/views/__browser__/mixed.page.tsx"),
})
try {
  const session = await check.page.context().newCDPSession(check.page)
  await session.send("Emulation.setTimezoneOverride", { timezoneId: TIME_ZONE })
  await check.page.clock.setFixedTime(new Date(CLOCK))
  await check.reload()
  await check.page.locator(".ProseMirror").waitFor()
  await check.page.waitForFunction(() => globalThis.Reflect.get(globalThis, "__t")?.ready() === true)
  const behavior = await observeCounterParity(
    check,
    { name: "effectCounter", selector: "[data-type='effectCounter']" },
    { name: "reactCounter", selector: "[data-type='reactCounter']" },
  )
  if (check.errors.length > 0) throw new Error(check.errors.join("\n"))
  const golden = { sourceSha: SOURCE, clock: CLOCK, timeZone: TIME_ZONE, behavior }
  await Bun.write(output, JSON.stringify(golden, null, 2) + "\n")
} finally {
  await check.close()
}

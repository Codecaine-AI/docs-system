// The browser check of reference-node.ts: the reference chip, an Effect UI node view, in a
// DocEditor in Chromium. Its Mounts place the tooltip above the chip (PlaceTooltip) and turn
// a click into the navigate event (NavigateOnClick).
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import type { Page } from "playwright"
import { eventually, hasCount, hasText, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

const css = `body { font: 16px system-ui; margin: 24px; }
.ProseMirror { border: 1px solid #999; padding: 8px 8px 8px 40px; outline: none; min-height: 200px; }
[role="tooltip"] { background: black; color: white; }`

describe("the reference chip in Chromium", () => {
  let check: BrowserCheck
  let page: Page
  const call = <A = unknown>(name: string, ...args: ReadonlyArray<unknown>) => check.call<A>(name, ...args)

  beforeAll(async () => {
    check = await openBrowserCheck({ page: join(import.meta.dir, "../__browser__/doc-editor.page.ts"), css })
    page = check.page
  }, 60_000)
  afterAll(() => check?.close())

  test("the chip flows in its line; a hover shows the path above it; a click peeks, a Mod-click navigates", async () => {
    await call("mount")
    const chip = page.locator("[data-doc-reference='true']").first()
    await hasCount(chip, 1)
    // Inline, on the line of the text around it.
    const line = await page.locator("[data-block-id='p2']").boundingBox()
    const chipBox = await chip.boundingBox()
    expect(chipBox!.height).toBeLessThan(line!.height + 1)
    expect(chipBox!.x).toBeGreaterThan(line!.x)

    await chip.hover()
    const tooltip = page.getByRole("tooltip")
    await hasText(tooltip, "guides/intro")
    expect(await chip.getAttribute("aria-describedby")).toBe(await tooltip.getAttribute("id"))
    const tipBox = await eventually(() => tooltip.boundingBox(), (value) => value !== null && value.y + value.height <= chipBox!.y + 1)
    expect(tipBox!.y).toBeLessThan(chipBox!.y)
    await page.mouse.move(5, 5)
    await hasCount(tooltip, 0)

    await chip.click()
    await chip.click({ modifiers: ["ControlOrMeta"] })
    const navigations = await eventually(() => call<Array<{ intent: string; ref: { path: string } }>>("navigations"), (value) => value.length === 2)
    expect(navigations.map((navigation) => navigation.intent)).toEqual(["peek", "navigate"])
    expect(navigations[0]!.ref.path).toBe("guides/intro")
    await call("unmount")
    expect(check.errors).toEqual([])
  }, 30_000)
})

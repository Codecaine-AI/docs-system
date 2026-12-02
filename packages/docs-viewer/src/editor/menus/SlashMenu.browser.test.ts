// The browser check of SlashMenu.ts: the slash menu of a DocEditor in Chromium. Its Mounts
// (PlaceSlashMenu, PlaceSlashSubMenu) place the panels with @floating-ui/dom as main's
// useFloating did.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import type { Page } from "playwright"
import { eventually, hasCount, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

const css = `body { font: 16px system-ui; margin: 24px; }
.ProseMirror { border: 1px solid #999; padding: 8px 8px 8px 40px; outline: none; min-height: 200px; }
[data-doc-slash-menu], [data-doc-slash-submenu] { background: white; border: 1px solid #333; width: 280px; max-height: 390px; overflow-y: auto; }
[data-doc-slash-menu-row] { display: flex; width: 100%; height: 44px; }`

describe("the slash menu in Chromium", () => {
  let check: BrowserCheck
  let page: Page
  const call = <A = unknown>(name: string, ...args: ReadonlyArray<unknown>) => check.call<A>(name, ...args)

  beforeAll(async () => {
    check = await openBrowserCheck({ page: join(import.meta.dir, "../__browser__/doc-editor.page.ts"), css })
    page = check.page
  }, 60_000)
  afterAll(() => check?.close())

  test("'/' opens the menu under the caret; hover, keys and the submenu work; a row inserts its block", async () => {
    await call("mount")
    await call("caretInEmptyParagraph")
    await page.keyboard.type("/")
    const menu = page.locator("[data-doc-slash-menu='true']")
    await hasCount(menu, 1)

    // Placed below the `/` the way useFloating placed it: absolute, translated, under the caret.
    const style = await eventually(() => menu.getAttribute("style"), (value) => (value ?? "").includes("translate(") && !(value ?? "").includes("translate(0px, 0px)"))
    expect(style).toContain("position: absolute")
    const caret = await page.locator(".ProseMirror p").last().boundingBox()
    const box = await menu.boundingBox()
    expect(box!.y).toBeGreaterThanOrEqual(caret!.y)

    // The editor keeps focus while the menu is open.
    expect(await call<boolean>("hasFocus")).toBe(true)

    // Hover moves the selection; the submenu row opens its panel to the right.
    await page.locator("[data-doc-slash-menu-row='Divider']").hover()
    await eventually(() => page.locator("[data-doc-slash-menu-row='Divider']").getAttribute("data-selected"), (value) => value === "true")
    await page.locator("[data-doc-slash-menu-row='Other Headings']").hover()
    const submenu = page.locator("[data-doc-slash-submenu='true']")
    await hasCount(submenu, 1)
    const parentRow = await page.locator("[data-doc-slash-menu-row='Other Headings']").boundingBox()
    const subBox = await eventually(() => submenu.boundingBox(), (value) => value !== null && value.x > parentRow!.x)
    expect(subBox!.x).toBeGreaterThan(parentRow!.x + parentRow!.width - 1)

    // Keys go to the menu: ArrowLeft closes the submenu, Escape closes the menu.
    await page.keyboard.press("ArrowLeft")
    await hasCount(submenu, 0)
    await page.keyboard.press("Escape")
    await hasCount(menu, 0)

    // Escape left the `/` in the line: remove it, type a fresh one, then press a row. Its
    // block replaces the empty line.
    await page.keyboard.press("Backspace")
    await page.keyboard.type("/")
    await hasCount(menu, 1)
    await page.locator("[data-doc-slash-menu-row='Heading 1']").click()
    await hasCount(menu, 0)
    await eventually(() => call<Array<string>>("blockTypes"), (types) => types.includes("docHeading"))
    expect(await call<boolean>("hasFocus")).toBe(true)
    await call("unmount")
    expect(check.errors).toEqual([])
  }, 30_000)
})

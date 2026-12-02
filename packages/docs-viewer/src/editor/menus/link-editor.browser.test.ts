// The browser check of link-editor.ts: the link popover of a DocEditor in Chromium. Its
// Mounts place the panel at the selection (PlaceLinkEditor), close it on a press outside,
// and move focus into the URL input (FocusLinkInput).
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import type { Page } from "playwright"
import { eventually, hasCount, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

const css = `body { font: 16px system-ui; margin: 24px; }
.ProseMirror { border: 1px solid #999; padding: 8px 8px 8px 40px; outline: none; min-height: 200px; }
[data-doc-link-editor] { background: white; border: 1px solid #333; width: 320px; display: flex; }`

describe("the link editor in Chromium", () => {
  let check: BrowserCheck
  let page: Page
  const call = <A = unknown>(name: string, ...args: ReadonlyArray<unknown>) => check.call<A>(name, ...args)
  const popover = () => page.locator("[data-doc-link-editor='true']")

  beforeAll(async () => {
    check = await openBrowserCheck({ page: join(import.meta.dir, "../__browser__/doc-editor.page.ts"), css })
    page = check.page
  }, 60_000)
  afterAll(() => check?.close())

  test("Mod-K opens the popover at the selection with focus in its input; Enter links the selection", async () => {
    await call("mount")
    await call("select", "Link me please", "Link")
    await page.keyboard.press("ControlOrMeta+k")
    await hasCount(popover(), 1)
    expect(await call("activeElement")).toEqual({ tag: "INPUT", link: true })
    await eventually(() => popover().getAttribute("style"), (value) => (value ?? "").includes("translate(") && !(value ?? "").includes("translate(0px, 0px)"))

    await page.keyboard.type("https://example.com")
    await page.keyboard.press("Enter")
    await hasCount(popover(), 0)
    await eventually(() => call<Array<string>>("links"), (links) => links.includes("https://example.com"))
    expect(await call<boolean>("hasFocus")).toBe(true)
    await call("unmount")
    expect(check.errors).toEqual([])
  }, 30_000)

  test("Escape closes without changes and hands focus back; a press outside closes it too", async () => {
    await call("mount")
    await call("select", "Link me please", "please")
    await page.keyboard.press("ControlOrMeta+k")
    await hasCount(popover(), 1)
    await page.keyboard.type("https://not-applied.example")
    await page.keyboard.press("Escape")
    await hasCount(popover(), 0)
    expect(await call<Array<string>>("links")).toEqual([])
    expect(await call<boolean>("hasFocus")).toBe(true)

    await page.keyboard.press("ControlOrMeta+k")
    await hasCount(popover(), 1)
    await page.mouse.click(5, 5)
    await hasCount(popover(), 0)
    expect(await call<Array<string>>("links")).toEqual([])
    await call("unmount")
    expect(check.errors).toEqual([])
  }, 30_000)
})

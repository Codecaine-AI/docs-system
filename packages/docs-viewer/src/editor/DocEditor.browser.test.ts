// The browser check of DocEditor.ts: the AttachDocEditor Mount runs @tiptap/core in Chromium.
//
// It proves: typing reaches the doc and undo and redo walk it back; Save writes it; a press
// on an atom block selects the node; and 30 mount and unmount cycles leave no DOM node,
// listener, timer or fiber behind.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { join } from "node:path"
import type { Page } from "playwright"
import { eventually, hasCount, openBrowserCheck, type BrowserCheck } from "../effect-ui/testing/browser-check"

type Counts = { nodes: number; listeners: { total: number; connected: number }; timers: number; fibers: number }
type Selection = { node: boolean; nodeType: string | null; from: number; to: number }

const css = `body { font: 16px system-ui; margin: 24px; }
.ProseMirror { border: 1px solid #999; padding: 8px 8px 8px 40px; outline: none; min-height: 200px; }
.ProseMirror-selectednode { outline: 2px solid #36f; }`

describe("DocEditor in Chromium", () => {
  let check: BrowserCheck
  let page: Page
  const call = <A = unknown>(name: string, ...args: ReadonlyArray<unknown>) => check.call<A>(name, ...args)

  beforeAll(async () => {
    check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/doc-editor.page.ts"), css })
    page = check.page
  }, 60_000)
  afterAll(() => check?.close())

  test("typing reaches the doc; undo and redo walk it back; Save writes it", async () => {
    await call("mount")
    await call("caretAtEndOf", "First paragraph")
    await page.keyboard.type(" typed")
    await eventually(() => call<string>("text"), (text) => text.includes("First paragraph typed"))
    await hasCount(page.locator("[data-doc-editor-dirty='true']"), 1)

    await page.keyboard.press("ControlOrMeta+z")
    await eventually(() => call<string>("text"), (text) => !text.includes("typed"))
    await page.keyboard.press("ControlOrMeta+Shift+z")
    await eventually(() => call<string>("text"), (text) => text.includes("First paragraph typed"))

    await page.getByRole("button", { name: "Save" }).click()
    await eventually(() => call<number>("saves"), (saves) => saves === 1)
    await hasCount(page.locator("[data-doc-editor-dirty='true']"), 0)
    await call("unmount")
    expect(check.errors).toEqual([])
  }, 30_000)

  test("a NodeSelection on an atom block marks its node view, and Delete removes the block", async () => {
    await call("mount")
    const divider = page.locator(".node-docDivider")
    await hasCount(divider, 1)
    await call("selectNode", "docDivider")
    const selection = await call<Selection>("selection")
    expect(selection).toMatchObject({ node: true, nodeType: "docDivider" })
    await eventually(() => divider.getAttribute("class"), (value) => (value ?? "").includes("ProseMirror-selectednode"))
    await page.keyboard.press("Delete")
    await hasCount(divider, 0)
    expect(await call<Array<string>>("blockTypes")).not.toContain("docDivider")
    await call("unmount")
    expect(check.errors).toEqual([])
  }, 30_000)

  test("30 mount and unmount cycles leave no DOM node, listener, timer or fiber", async () => {
    await check.reload()
    // One cycle first: tiptap and the runtime set up what lives as long as the page.
    await call("cycles", 1)
    // The base is the settled page: a timer the last unmount started (a short one that
    // clears itself) must not be counted as part of it.
    const base = await eventually(() => call<Counts>("counts"), (value) => value.timers === 0 && value.fibers === 0)
    await call("cycles", 30)
    const after = await eventually(
      () => call<Counts>("counts"),
      (value) => value.fibers === base.fibers && value.timers === base.timers,
    )
    expect(after).toEqual(base)
    expect(check.errors).toEqual([])
  }, 60_000)
})

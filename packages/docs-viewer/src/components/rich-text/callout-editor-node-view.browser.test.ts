// The browser check of the callout's node view (callout-editor-node-view.ts) in a
// real tiptap editor: the head is furniture, the body is the node's contentDOM
// and edits like a paragraph, undo keeps the attrs, and removing the node
// leaves no listener, fiber or Scope behind. One test also renders a callout
// with typed body text, an app embed with a resolved URL and a table together.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, hasText, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

type Counts = {
  nodeViews: number
  liveViews: number
  listeners: { total: number; connected: number }
  fibers: { started: number; ended: number; live: number }
  bodyOverflow: string
}

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({
    page: join(import.meta.dir, "__browser__/editor.page.ts"),
    css: "body { font: 16px system-ui; margin: 24px; } .ProseMirror { outline: none; }",
  })
}, 60_000)
afterAll(() => check?.close())

test("the callout's body edits like a paragraph inside the editor's one editing host", async () => {
  const { page, call } = check
  const callout = page.locator(".node-docCallout")
  await hasText(callout.locator("[data-callout-title]"), "Check this")
  expect(await callout.locator("[data-callout-label]").textContent()).toBe("Requirement")
  expect(await callout.locator("aside").getAttribute("data-callout-tone")).toBe("warning")
  expect(await callout.locator("[data-callout-head]").getAttribute("contenteditable")).toBe("false")
  // The contentDOM sits in the card's body, and the editor root is its editing host.
  const body = callout.locator("[data-callout-body] [data-node-view-content] [data-node-view-content-react]")
  expect(await body.count()).toBe(1)
  expect(await body.evaluate((element) => element.closest("[contenteditable='true']")?.classList.contains("ProseMirror"))).toBe(true)

  await body.click()
  await page.keyboard.type("Typed body")
  expect(await call("textOf", "docCallout")).toBe("Typed body")
  expect(await call("hasFocus")).toBe(true)
  await hasText(callout.locator("[data-callout-body]"), "Typed body")
  // Enter splits the body's text like a paragraph; Backspace joins it back.
  await page.keyboard.press("Enter")
  await page.keyboard.press("Backspace")
  expect(await call("textOf", "docCallout")).toBe("Typed body")

  await call("closeHistory")
  await call("undo")
  expect(await call("textOf", "docCallout")).toBe("")
  expect((await call<{ blockProps: unknown }>("attrsOf", "docCallout")).blockProps).toEqual({ tone: "warning", title: "Check this", kind: "Requirement" })

  // New attrs re-render the card in place: the body keeps its node.
  await body.evaluate((element) => ((element as unknown as { __mark: string }).__mark = "same"))
  await call("setBlockProps", "docCallout", { tone: "success", title: "Saved" })
  await hasText(callout.locator("[data-callout-title]"), "Saved")
  expect(await callout.locator("aside").getAttribute("data-callout-tone")).toBe("success")
  expect(await body.evaluate((element) => (element as unknown as { __mark?: string }).__mark)).toBe("same")
  expect(check.errors).toEqual([])
}, 30_000)

test("a callout with typed text, an app embed with a resolved URL and a table render in one editor", async () => {
  const { page, call } = check
  await check.reload()
  const callout = page.locator(".node-docCallout")
  const body = callout.locator("[data-node-view-content-react]")
  await body.click()
  await page.keyboard.type("Ship it")
  await hasText(callout.locator("[data-callout-body]"), "Ship it")

  const app = page.locator(".node-docAppEmbed")
  await app.getByRole("button", { name: "Start Map" }).click()
  const frame = app.locator("iframe[data-app-embed-frame]")
  await eventually(() => frame.count(), (count) => count === 1)
  expect(await frame.getAttribute("src")).toStartWith("data:text/html,")
  expect(await frame.getAttribute("sandbox")).toBe("allow-scripts allow-pointer-lock allow-downloads")
  // The app's own page loads in the sandboxed frame.
  const appFrame = await eventually(async () => page.frames().find((f) => f.url().startsWith("data:text/html")), (f) => f !== undefined)
  await eventually(() => appFrame!.locator("#app").textContent(), (text) => text === "App graph / map ready")

  // The structured table's own node view is still being ported: the table shows through the shared atom node view.
  expect(await call<boolean>("hasTable")).toBe(true)
  {
    const table = page.locator(".node-docStructuredTable")
    await eventually(() => table.locator("table").count(), (count) => count === 1)
    expect(await table.locator("table").textContent()).toContain("App embed")
  }
  expect(await call("textOf", "docCallout")).toBe("Ship it")
  expect(check.errors).toEqual([])
}, 30_000)

test("removing the blocks closes every node view and leaves nothing behind", async () => {
  const { call } = check
  await check.reload()
  const removeAll = async () => {
    await call("removeBlocks")
    await call("allClosed")
    return eventually(() => call<Counts>("counts"), (counts) => counts.fibers.live === 0 && counts.liveViews === 0)
  }
  await eventually(() => call<Counts>("counts"), (counts) => counts.nodeViews >= 5)
  const first = await removeAll()
  expect(first.nodeViews).toBe(0)
  // A second round of the same node views ends where the first did: nothing piles up.
  await call("restoreBlocks")
  const mounted = await eventually(() => call<Counts>("counts"), (counts) => counts.nodeViews >= 5)
  expect(mounted.listeners.total).toBeGreaterThan(first.listeners.total)
  const second = await removeAll()
  expect(second.listeners).toEqual(first.listeners)
  expect(second.bodyOverflow).toBe("")
  expect(check.errors).toEqual([])
}, 30_000)

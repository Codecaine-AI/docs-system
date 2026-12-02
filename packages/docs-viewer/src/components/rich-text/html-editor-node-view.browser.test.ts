// The browser check of the HTML block's node view (html-editor-node-view.ts) in a
// real tiptap editor: the sandboxed frame measures its artifact through the
// bridge, the inline area caps and scrolls, and Expand and Close work inside
// the editor without touching the doc.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/editor.page.ts") })
}, 60_000)
afterAll(() => check?.close())

test("the HTML block sizes its sandboxed frame and expands and closes inside the editor", async () => {
  const { page, call } = check
  const node = page.locator(".node-docHtml")
  const frame = node.locator("iframe[data-docs-html-frame]")
  expect(await frame.getAttribute("sandbox")).toBe("allow-scripts")
  expect(await frame.getAttribute("referrerpolicy")).toBe("no-referrer")
  // The bridge reports the artifact's 900px height; the inline area stops at min(600px, 70vh) and scrolls.
  await eventually(() => frame.evaluate((element) => (element as HTMLElement).style.height), (height) => height === "900px")
  const area = node.locator("[data-docs-html-area]")
  const cap = await page.evaluate(() => Math.min(600, window.innerHeight * 0.7))
  await eventually(async () => parseFloat(await area.evaluate((element) => (element as HTMLElement).style.height)), (height) => Math.abs(height - cap) < 1)
  expect(await area.evaluate((element) => (element as HTMLElement).style.overflowY)).toBe("auto")

  const before = JSON.stringify(await call("doc"))
  await node.getByRole("button", { name: "Expand HTML content" }).click()
  const dialog = node.locator("dialog")
  await eventually(() => dialog.getAttribute("role"), (role) => role === "dialog")
  expect(await dialog.evaluate((element) => (element as HTMLDialogElement).open)).toBe(true)
  await node.getByRole("button", { name: "100%" }).click()
  await eventually(() => node.locator("output[aria-label='Zoom level']").textContent(), (text) => text === "100%")
  await node.getByRole("button", { name: "Close HTML viewer" }).click()
  await eventually(() => dialog.getAttribute("role"), (role) => role === "group")
  expect(await dialog.evaluate((element) => (element as HTMLDialogElement).open)).toBe(false)
  expect(await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))).toBe("Expand HTML content")
  expect(JSON.stringify(await call("doc"))).toBe(before)
  expect(check.errors).toEqual([])
}, 30_000)

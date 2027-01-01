// The browser check of the HTML block's node view (html-editor-node-view.ts) in a
// real tiptap editor: the sandboxed frame measures its artifact through the
// bridge, the inline area caps and scrolls, and Expand and Close work inside
// the editor without touching the doc.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  const tokens = readFileSync(new URL(import.meta.resolve("@codecaine-ai/design-system/tokens.css")), "utf8")
  const styles = readFileSync(join(import.meta.dir, "../../styles/rich-text.css"), "utf8")
  // Match Tailwind's iframe reset and the Slides host's figure reset.
  const host = "iframe.border-0 { border: 0 } .node-docHtml figure { margin: 0 !important; width: 100% }"
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/editor.page.ts"), css: tokens + styles + host })
}, 60_000)
afterAll(() => check?.close())

test("the HTML block sizes its sandboxed frame and expands and closes inside the editor", async () => {
  const { page, call } = check
  const node = page.locator(".node-docHtml")
  const frame = node.locator("iframe[data-docs-html-frame]")
  expect(await frame.getAttribute("title")).toBe("Diagram")
  expect(await node.textContent()).toBe("Diagram")
  expect(await frame.getAttribute("sandbox")).toBe("allow-scripts")
  expect(await frame.getAttribute("referrerpolicy")).toBe("no-referrer")
  // The bridge reports the artifact's 900px height; the inline area stops at min(600px, 70vh) and scrolls.
  await eventually(() => frame.evaluate((element) => (element as HTMLElement).style.height), (height) => height === "900px")
  const area = node.locator("[data-docs-html-area]")
  const cap = await page.evaluate(() => Math.min(600, window.innerHeight * 0.7))
  await eventually(async () => parseFloat(await area.evaluate((element) => (element as HTMLElement).style.height)), (height) => Math.abs(height - cap) < 1)
  expect(await area.evaluate((element) => (element as HTMLElement).style.overflowY)).toBe("auto")
  const margins = await frame.evaluate((element) => {
    const figure = element.closest("figure")!
    const outer = figure.getBoundingClientRect()
    const inner = element.getBoundingClientRect()
    const expand = figure.querySelector(".docs-html-expand")!.getBoundingClientRect()
    const host = figure.parentElement!.getBoundingClientRect()
    return { left: inner.left - outer.left, right: outer.right - inner.right, gap: expand.left - inner.right, overflow: expand.right - host.right }
  })
  expect(Math.abs(margins.left - margins.right)).toBeLessThan(2)
  expect(margins.gap).toBeGreaterThan(0)
  expect(margins.overflow).toBeLessThanOrEqual(1)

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

test("an interactive drawing keeps its document and controls through expansion and Escape", async () => {
  const { page, call } = check
  await call("setBlockProps", "docHtml", {
    html: '<figure aria-label="Rail &amp; bus"><button onclick="this.textContent++">0</button></figure>',
    allowScripts: true,
  })
  const node = page.locator(".node-docHtml")
  const frame = node.locator("iframe[data-docs-html-frame]")
  const counter = frame.contentFrame().getByRole("button")
  const expand = node.getByRole("button", { name: "Expand HTML content" })
  const before = await call("doc")
  await counter.click()
  expect(await counter.textContent()).toBe("1")
  expect(await frame.getAttribute("title")).toBe("Rail & bus")
  await expand.click()
  await node.getByRole("button", { name: "Zoom in" }).click()
  expect(await counter.textContent()).toBe("1")
  await counter.click()
  await page.keyboard.press("Escape")
  await eventually(() => expand.evaluate((button) => button === document.activeElement), Boolean)
  expect(await counter.textContent()).toBe("2")
  expect(await call("doc")).toEqual(before)
  expect(check.errors).toEqual([])
}, 30_000)

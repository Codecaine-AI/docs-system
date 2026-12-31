// The browser check of the app embed's node view (app-embed-editor-node-view.ts)
// in a real tiptap editor: the host from the node-view context resolves the
// reference, Start runs the app's page in the sandboxed frame, Stop ends it,
// and an editor host without a resolver shows "App not available here".
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, hasText, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/editor.page.ts") })
}, 60_000)
afterAll(() => check?.close())

test("Start runs the resolved app in the editor, Stop ends it, and no host shows the unavailable note", async () => {
  const { page, call } = check
  const node = page.locator(".node-docAppEmbed")
  const panel = node.locator("[data-docs-block-type='app-embed']")
  expect(await node.locator("[data-node-view-wrapper]").getAttribute("contenteditable")).toBe("false")
  expect(await node.locator("[data-node-view-wrapper]").getAttribute("data-doc-lane")).toBe("wide")
  await eventually(() => panel.getAttribute("data-app-embed-state"), (state) => state === "idle")

  // A press on Start does not select the node or move the doc: the button takes it.
  const before = JSON.stringify(await call("doc"))
  await node.getByRole("button", { name: "Start Map" }).click()
  await eventually(() => panel.getAttribute("data-app-embed-state"), (state) => state === "live")
  const frame = await eventually(async () => page.frames().find((f) => f.url().startsWith("data:text/html")), (f) => f !== undefined)
  await eventually(() => frame!.locator("#app").textContent(), (text) => text === "App graph / map ready")
  expect(await node.getByRole("link", { name: "Open in new window" }).getAttribute("href")).toStartWith("data:text/html,")
  expect(JSON.stringify(await call("doc"))).toBe(before)

  await node.getByRole("button", { name: "Stop" }).click()
  await eventually(() => panel.getAttribute("data-app-embed-state"), (state) => state === "idle")
  expect(await node.locator("iframe").count()).toBe(0)

  // The editor host takes its resolver away.
  await call("dropAppHost")
  await eventually(() => panel.getAttribute("data-app-embed-state"), (state) => state === "unavailable")
  await hasText(panel.locator("span").first(), "App not available here")
  expect(await panel.textContent()).not.toContain("graph · map")
  expect(await panel.textContent()).toContain("Map")
  expect(check.errors).toEqual([])
}, 30_000)

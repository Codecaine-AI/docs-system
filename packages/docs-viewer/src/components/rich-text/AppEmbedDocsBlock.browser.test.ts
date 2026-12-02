// The browser check of the app embed block (AppEmbedDocsBlock.ts): Start runs the
// resolved app in its sandboxed frame, one embed is live per window, a host
// change reloads the live frame through the ReloadAppFrame mount, Stop and
// unmount leave no listener, host subscription or fiber behind.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import type { Frame } from "playwright"
import { eventually, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/blocks.page.ts") })
}, 60_000)
afterAll(() => check?.close())

test("one live app per window, reloads on a host change, and nothing left after unmount", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount", "app")
  const embed = (id: string) => page.locator(`[data-docs-block-type='app-embed'][data-source-id='${id}']`)
  const state = (id: string) => embed(id).getAttribute("data-app-embed-state")
  expect(await state("third")).toBe("unavailable")
  expect(await embed("third").textContent()).toContain("App not available here")

  await embed("first").getByRole("button", { name: "Start First" }).click()
  await eventually(() => state("first"), (value) => value === "live")
  const appFrame = () => page.frames().find((frame) => frame.url().startsWith("data:text/html")) as Frame
  await eventually(async () => appFrame()?.locator("#app").textContent(), (text) => text === "App graph v0")
  expect(await call("appListeners", "graph")).toBe(1)

  // The host reports a change: the same frame loads the new src.
  await embed("first").locator("iframe").evaluate((element) => ((element as unknown as { __mark: string }).__mark = "same"))
  await call("changeApp", "graph")
  await eventually(async () => appFrame()?.locator("#app").textContent(), (text) => text === "App graph v1")
  expect(await embed("first").locator("iframe").evaluate((element) => (element as unknown as { __mark?: string }).__mark)).toBe("same")
  expect(await embed("first").getByRole("link", { name: "Open in new window" }).getAttribute("href")).toContain("v1")

  // Starting the second stops the first.
  await embed("second").getByRole("button", { name: "Start Second" }).click()
  await eventually(() => state("second"), (value) => value === "live")
  await eventually(() => state("first"), (value) => value === "idle")
  expect(await page.locator("iframe").count()).toBe(1)
  expect(await call("appListeners", "graph")).toBe(0)
  expect(await call("appListeners", "board")).toBe(1)

  await embed("second").getByRole("button", { name: "Stop" }).click()
  await eventually(() => state("second"), (value) => value === "idle")
  expect(await call("appListeners", "board")).toBe(0)

  await embed("first").getByRole("button", { name: "Start First" }).click()
  await eventually(() => state("first"), (value) => value === "live")
  await call("unmount")
  expect(await call("appListeners", "graph")).toBe(0)
  await eventually(() => call<{ fibers: number }>("counts"), (counts) => counts.fibers === 0)
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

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

  expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
  await embed("first").getByRole("button", { name: "Start First" }).press("Enter")
  await eventually(() => state("first"), (value) => value === "live")
  expect(await embed("first").getByRole("button", { name: "Stop" }).evaluate((button) => button === document.activeElement)).toBe(true)
  expect(await embed("first").locator("iframe").getAttribute("sandbox")).toBe("allow-scripts allow-pointer-lock allow-downloads")
  const appFrame = () => page.frames().find((frame) => frame.url().startsWith("data:text/html")) as Frame
  await eventually(async () => appFrame()?.locator("#app").textContent(), (text) => text === "App graph v0")
  expect(await call("appListeners", "graph")).toBe(1)

  // The host reports a change: the same frame loads the new src.
  await embed("first").locator("iframe").evaluate((element) => ((element as unknown as { __mark: string }).__mark = "same"))
  const firstOpen = embed("first").getByRole("link", { name: "Open in new window" })
  await firstOpen.focus()
  await call("changeApp", "graph")
  await eventually(async () => appFrame()?.locator("#app").textContent(), (text) => text === "App graph v1")
  expect(await embed("first").locator("iframe").evaluate((element) => (element as unknown as { __mark?: string }).__mark)).toBe("same")
  expect(await firstOpen.getAttribute("href")).toContain("v1")
  expect(await firstOpen.evaluate((link) => link === document.activeElement)).toBe(true)

  // Starting the second stops the first.
  const secondStart = embed("second").getByRole("button", { name: "Start Second" })
  await secondStart.press("Space")
  await eventually(() => state("second"), (value) => value === "live")
  await eventually(() => state("first"), (value) => value === "idle")
  expect(await page.locator("iframe").count()).toBe(1)
  expect(await call("appListeners", "graph")).toBe(0)
  expect(await call("appListeners", "board")).toBe(1)

  const secondStop = embed("second").getByRole("button", { name: "Stop" })
  expect(await secondStop.evaluate((button) => button === document.activeElement)).toBe(true)
  const open = embed("second").getByRole("link", { name: "Open in new window" })
  await open.focus()
  await page.keyboard.press("Tab")
  expect(await secondStop.evaluate((button) => button === document.activeElement)).toBe(true)
  await page.keyboard.press("Space")
  await eventually(() => state("second"), (value) => value === "idle")
  expect(await secondStart.evaluate((button) => button === document.activeElement)).toBe(true)
  expect(await call("appListeners", "board")).toBe(0)

  await embed("first").getByRole("button", { name: "Start First" }).click()
  await eventually(() => state("first"), (value) => value === "live")
  await call("unmount")
  expect(await call("appListeners", "graph")).toBe(0)
  await eventually(() => call<{ fibers: number }>("counts"), (counts) => counts.fibers === 0)
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

test("touch can start an app, reach Open without hover and stop it", async () => {
  const page = await check.page.context().browser()!.newPage({ hasTouch: true, viewport: { width: 360, height: 640 } })
  try {
    await page.goto(check.page.url())
    await page.evaluate(() => (globalThis as unknown as { __t: { mount: (name: string) => Promise<void> } }).__t.mount("app"))
    const panel = page.locator('[data-source-id="first"]')
    await panel.getByRole("button", { name: "Start First" }).tap()
    const open = panel.getByRole("link", { name: "Open in new window" })
    await open.tap({ trial: true })
    await panel.getByRole("button", { name: "Stop" }).tap()
    await eventually(() => panel.getAttribute("data-app-embed-state"), (state) => state === "idle")
  } finally {
    await page.close()
  }
}, 30_000)

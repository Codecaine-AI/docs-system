// The browser check of Plannotator.ts: the RenderAnnotationPanel mount hosts the React panel in a
// display: contents element, renders it again on new props, passes the Promise callbacks
// through, reports the panel's clear request, and unmounts the React root with nothing left.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, hasCount, openBrowserCheck, type BrowserCheck } from "../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "Plannotator.page.ts") })
}, 60_000)
afterAll(() => check?.close())

test("the React panel mounts, follows new props, calls back, and unmounts with nothing left", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("mount")
  await hasCount(page.locator('[data-plannotator="root"]'), 1)
  expect(await call("hostDisplay")).toBe("contents")

  // The composer posts through the host's Promise callback.
  await page.locator("textarea").fill("Tighten this.")
  await page.getByText("Post annotation").click()
  await eventually(() => call<Array<unknown>>("calls"), (calls) => calls.length === 1)
  expect(await call("calls")).toEqual([{ add: { target: { kind: "block", blockId: "p1" }, body: "Tighten this.", intent: "note" } }])

  // New props render the panel again; the Run agent result shows inline.
  await call("addAnnotation")
  await page.getByText("Run agent").click()
  await hasCount(page.locator("[data-plannotator-agent-error]"), 1)

  await page.getByText("Cancel").first().click()
  await eventually(() => call<Array<string>>("emitted"), (emitted) => emitted.length === 1)
  expect(await call("emitted")).toEqual(["RequestedClearSelection"])

  await call("unmount")
  type Counts = { nodes: number; listeners: { connected: number; total: number } }
  const after = await call<Counts>("counts")
  expect(after.nodes).toBe((base as Counts).nodes)
  // React adds one document listener (selectionchange) the first time a root mounts, and keeps it.
  expect(after.listeners.connected).toBe((base as Counts).listeners.connected + 1)
  // A second mount leaves nothing more behind.
  await call("mount")
  await hasCount(page.locator('[data-plannotator="root"]'), 1)
  await call("unmount")
  expect((await call<Counts>("counts")).listeners.connected).toBe(after.listeners.connected)
  expect(check.errors).toEqual([])
}, 30_000)

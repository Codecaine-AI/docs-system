// The browser check of Plannotator.ts with the real pointer in Chromium: the Effect UI
// AnnotationPanel renders as the Plannotator's child, a click on a block selects it, the
// composer posts through the host's Promise callback with the latest selection, Run agent,
// Undo, Reply and Resolve go through theirs, the focus and clear requests reach the host,
// and unmount leaves no node, listener or timer behind.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, hasCount, hasText, openBrowserCheck, type BrowserCheck } from "../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({
    page: join(import.meta.dir, "Plannotator.page.ts"),
    body: '<p data-block-id="p1">Intro paragraph.</p><p data-block-id="p2">Second paragraph.</p><div id="root"></div>',
  })
}, 60_000)
afterAll(() => check?.close())

type Counts = { nodes: number; listeners: { connected: number; total: number }; timers: number }

test("select a block, compose, post, run the agent, undo, reply, focus and resolve, then unmount with nothing left", async () => {
  const { page, call } = check
  page.setDefaultTimeout(5000)
  const base = await call<Counts>("counts")
  await call("mount")
  await hasCount(page.locator('[data-plannotator="root"]'), 1)
  expect(await call("hostDisplay")).toBe("contents")

  // A click on the first block, then the second: the composer follows the latest selection.
  await page.locator('[data-block-id="p1"]').click()
  await hasText(page.getByText(/Annotating:/), "Annotating: Intro paragraph.")
  await page.getByRole("button", { name: "Agent request" }).click()
  await page.locator("textarea").click()
  await page.keyboard.type("Tighten this.")
  await page.locator('[data-block-id="p2"]').click()
  await hasText(page.getByText(/Annotating:/), "Annotating: Second paragraph.")
  await page.getByRole("button", { name: "Post annotation" }).click()
  await eventually(() => call<Array<unknown>>("calls"), (calls) => calls.length === 1)
  expect(await call("calls")).toEqual([
    { add: { target: { kind: "block", blockId: "p2" }, body: "Tighten this.", intent: "agent-request" } },
  ])
  // A post clears the selection through the host.
  await hasCount(page.getByText(/Annotating:/), 0)
  await hasCount(page.locator('[data-plannotator-target="block:p2"]'), 1)

  // Run agent, then Undo, whose ok:false detail shows inline.
  await page.getByRole("button", { name: "Run agent" }).click()
  await hasText(page.getByText(/Tightened it\./), "Agent run: Tightened it.")
  await page.getByRole("button", { name: "Undo" }).click()
  await hasCount(page.locator("[data-plannotator-agent-error]"), 1)
  await hasText(page.locator("[data-plannotator-agent-error]"), "The patch is already gone.")

  // Reply.
  await page.locator("[data-plannotator-reply-open]").click()
  await page.keyboard.type("Done?")
  await page.locator("[data-plannotator-reply-submit]").click()
  await hasText(page.getByText("Done?"), "Done?")

  // The group label asks the host to focus the annotation's target.
  await page.getByRole("button", { name: "Block p2" }).click()

  // Resolve.
  await page.getByRole("button", { name: "Resolve" }).click()
  await eventually(() => call<Array<string>>("status"), (status) => status.join() === "a1:resolved")
  await hasText(page.getByText("Resolved"), "Resolved")

  expect(await call("calls")).toEqual([
    { add: { target: { kind: "block", blockId: "p2" }, body: "Tighten this.", intent: "agent-request" } },
    { run: "a1" },
    { undo: "patch-1", changedIds: ["p1"] },
    { reply: "a1", body: "Done?" },
    { resolve: "a1" },
  ])
  expect(await call("emitted")).toEqual(["RequestedClearSelection", { focus: { kind: "block", blockId: "p2" } }])

  await call("unmount")
  const after = await call<Counts>("counts")
  expect(after.nodes).toBe(base.nodes)
  expect(after.listeners.connected).toBe(base.listeners.connected)
  expect(after.timers).toBe(base.timers)
  // A second mount and unmount leaves nothing more behind.
  await call("mount")
  await hasCount(page.locator('[data-plannotator="root"]'), 1)
  await call("unmount")
  expect(await call<Counts>("counts")).toEqual(after)
  expect(check.errors).toEqual([])
}, 30_000)

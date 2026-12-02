import { expect, test } from "@playwright/test"
import { counts, t, watchErrors } from "./helpers.ts"

watchErrors("/mixed.html")

test("one editor holds a ReactNodeViewRenderer node and an EffectUiNodeView node", async ({ page }) => {
  await page.waitForFunction(() => (globalThis as any).__t.ready())
  const base = await counts(page)
  const baseList = await page.evaluate(() => (globalThis as any).__probes.connectedListeners())
  const effectCard = page.locator("[data-type='effectCounter']")
  const reactCard = page.locator("[data-type='reactCounter']")

  await t(page, "insert", "reactCounter", "react")
  await t(page, "insert", "effectCounter", "effect")
  await expect(reactCard.getByTestId("label")).toHaveText("react")
  await expect(effectCard.getByTestId("label")).toHaveText("effect")

  // Both handle their own clicks, and both write back to the doc.
  await reactCard.getByTestId("increment").click()
  await effectCard.getByTestId("increment").click()
  await effectCard.getByTestId("increment").click()
  await expect(reactCard.getByTestId("increment")).toHaveText("Count: 1")
  await expect(effectCard.getByTestId("increment")).toHaveText("Count: 2")
  await reactCard.getByTestId("rename").click()
  await effectCard.getByTestId("rename").click()
  await expect(reactCard.getByTestId("label")).toHaveText("react!")
  await expect(effectCard.getByTestId("label")).toHaveText("effect!")
  const types = (await t<any>(page, "doc")).content.map((n: any) => [n.type, n.attrs?.label])
  expect(types).toEqual([["paragraph", undefined], ["effectCounter", "effect!"], ["reactCounter", "react!"], ["paragraph", undefined]])

  // Transactions from outside reach both.
  await t(page, "setLabel", "reactCounter", "outside r")
  await t(page, "setLabel", "effectCounter", "outside e")
  await expect(reactCard.getByTestId("label")).toHaveText("outside r")
  await expect(effectCard.getByTestId("label")).toHaveText("outside e")

  // Typing still edits the doc.
  await page.locator(".ProseMirror p").first().click()
  await page.keyboard.press("End")
  await page.keyboard.type(" typed")
  expect((await t<any>(page, "doc")).content[0].content[0].text).toBe("before typed")

  // Delete both: back to the counts before.
  await t(page, "remove", "reactCounter")
  await t(page, "remove", "effectCounter")
  await t(page, "allClosed")
  await expect.poll(async () => (await counts(page)).fibers.live).toBe(0)
  const removed = await counts(page)
  console.log("mixed base", JSON.stringify(base), "after delete", JSON.stringify(removed))
  expect(removed.nodeViews).toBe(0)
  expect(removed.openScopes).toBe(0)
  expect(removed.domNodes).toBe(base.domNodes)
  expect(removed.listeners.connected).toBe(base.listeners.connected)
  // React adds its event listeners to each portal container and never removes them. Those
  // containers are detached and collectable. Nothing else may hold a listener.
  const onlyReact = async () => {
    const detached = await page.evaluate(() => (globalThis as any).__probes.detachedTargets())
    const notReact = detached.filter((d: any) => !d.target.includes("react-renderer"))
    return { notReact, reactListeners: detached.reduce((n: number, d: any) => n + d.count, 0) }
  }
  const afterDelete = await onlyReact()
  console.log("detached after delete", JSON.stringify(afterDelete))
  expect(afterDelete.notReact).toEqual([])
  expect(removed.listeners.total).toBe(base.listeners.total + afterDelete.reactListeners)

  // Unmount the React app with an Effect UI node still in it: the editor and its runtime go.
  await t(page, "insert", "effectCounter", "left in")
  await t(page, "insert", "reactCounter", "left in")
  await expect(effectCard.getByTestId("label")).toHaveText("left in")
  const unmounted = await t<{ destroyed: boolean; disposed: boolean }>(page, "unmountApp")
  expect(unmounted).toEqual({ destroyed: true, disposed: true })
  await t(page, "allClosed")
  await expect.poll(async () => (await counts(page)).fibers.live).toBe(0)
  const gone = await counts(page)
  const preApp = await t<{ domNodes: number }>(page, "preApp")
  console.log("after unmount", JSON.stringify(gone), "pre-app DOM", preApp.domNodes)
  expect(gone.openScopes).toBe(0)
  expect(gone.mounts).toBe(2)
  expect(gone.nodeViews).toBe(0)
  expect(gone.domNodes).toBe(preApp.domNodes)
  // What stays connected is only on window and document, and was there before: Playwright's
  // probes and React's one document selectionchange. ProseMirror's selectionchange is gone.
  const left: Array<string> = await page.evaluate(() =>
    (globalThis as any).__probes.connectedListeners({ exclude: document.getElementById("root") })
  )
  console.log("connected after unmount", JSON.stringify(left))
  expect(left.filter((l) => !l.startsWith("window ") && !l.startsWith("document "))).toEqual([])
  const baseGlobal = baseList.filter((l: string) => l.startsWith("window ") || l.startsWith("document "))
  const selectionchange = (xs: Array<string>) => xs.filter((l) => l === "document selectionchange").length
  expect(selectionchange(left)).toBe(selectionchange(baseGlobal) - 1)
  expect(left.filter((l) => l !== "document selectionchange")).toEqual(baseGlobal.filter((l: string) => l !== "document selectionchange"))
  const afterUnmount = await onlyReact()
  console.log("detached after unmount", JSON.stringify({ notReact: afterUnmount.notReact.length, reactListeners: afterUnmount.reactListeners }))
  expect(afterUnmount.notReact).toEqual([])
})

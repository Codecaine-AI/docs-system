import { expect, test } from "@playwright/test"
import { card, counts, t, watchErrors } from "./helpers.ts"

watchErrors()

const decodeErrors = (page: import("@playwright/test").Page) =>
  page.evaluate(() =>
    (globalThis as any).__t.logs
      .filter((log: any) => log.level === "Error")
      .flatMap((log: any) => (Array.isArray(log.message) ? log.message : [log.message]))
      .filter((m: any) => m?._tag === "NodeAttrsDecodeError")
      .map((m: any) => ({ _tag: m._tag, node: m.node, attrs: m.attrs }))
  )

test("a bad attr shows the fallback view and logs a tagged error, and the editor never throws", async ({ page }) => {
  // Bad on insert.
  await t(page, "insert", 42)
  await expect(card(page).getByTestId("node-view-fallback")).toBeVisible()
  expect(await decodeErrors(page)).toEqual([{ _tag: "NodeAttrsDecodeError", node: "effectCounter", attrs: { label: 42 } }])

  // Good again through a transaction: the same mount leaves the fallback.
  await t(page, "setLabel", "fixed")
  await expect(card(page).getByTestId("label")).toHaveText("fixed")
  await expect(card(page).getByTestId("node-view-fallback")).toHaveCount(0)

  // Bad on update.
  await t(page, "setLabel", { not: "a string" })
  await expect(card(page).getByTestId("node-view-fallback")).toBeVisible()
  expect(await decodeErrors(page)).toHaveLength(2)
  expect((await counts(page)).mounts).toBe(1)

  // The editor still edits around it.
  await page.locator(".ProseMirror p").first().click()
  await page.keyboard.press("End")
  await page.keyboard.type(" ok")
  expect(await t<string>(page, "text")).toContain("before ok")
})

import { expect, test } from "@playwright/test"
import { card, ctrl, t, watchErrors } from "./helpers.ts"

watchErrors()

test("the sub-tree writes its attrs back through an editor transaction, with undo and redo", async ({ page }) => {
  await t(page, "insert", "draft")
  await expect(card(page).getByTestId("label")).toHaveText("draft")
  await card(page).getByTestId("increment").click()

  // Focus the editor in the paragraph after the node, so undo and redo keys reach it.
  await page.locator(".ProseMirror p").last().click()
  const rename = card(page).getByTestId("rename")
  await rename.click()
  await expect(card(page).getByTestId("label")).toHaveText("draft!")
  await rename.click()
  await expect(card(page).getByTestId("label")).toHaveText("draft!!")
  const attr = () => page.evaluate(() => (globalThis as any).__t.doc().content[1].attrs.label)
  expect(await attr()).toBe("draft!!")

  // Each write is its own undo step. The card is not remounted: its count stays.
  await page.keyboard.press(`${ctrl}+z`)
  await expect(card(page).getByTestId("label")).toHaveText("draft!")
  expect(await attr()).toBe("draft!")
  await page.keyboard.press(`${ctrl}+z`)
  await expect(card(page).getByTestId("label")).toHaveText("draft")
  await page.keyboard.press(`${ctrl}+Shift+z`)
  await expect(card(page).getByTestId("label")).toHaveText("draft!")
  await page.evaluate(() => (globalThis as any).__t.editor.commands.redo())
  await expect(card(page).getByTestId("label")).toHaveText("draft!!")
  await expect(card(page).getByTestId("increment")).toHaveText("Count: 1")
  expect((await t<{ mounts: number }>(page, "counts")).mounts).toBe(1)
})

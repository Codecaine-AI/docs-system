import { expect, test } from "@playwright/test"
import { callout, counts, ctrl, t, watchErrors } from "./helpers.ts"

watchErrors()

test("a contentDOM node: ProseMirror keeps the body, Effect UI draws the chrome", async ({ page }) => {
  const base = await counts(page)
  await t(page, "insertCallout", "info", "body")
  const body = callout(page).getByTestId("callout-body")
  // PlaceContent moved the contentDOM into the chrome's body element.
  await expect(body.locator("[data-node-view-content] p")).toHaveText("body")
  await expect(callout(page).getByTestId("tone")).toHaveText("info")

  // Typing, Enter and selection inside the body.
  await body.locator("p").click()
  await page.keyboard.press("End")
  await page.keyboard.type(" text")
  await page.keyboard.press("Enter")
  await page.keyboard.type("second")
  const calloutJson = () => page.evaluate(() => (globalThis as any).__t.doc().content[1])
  let json = await calloutJson()
  expect(json.type).toBe("effectCallout")
  expect(json.content.map((p: any) => p.content?.[0]?.text)).toEqual(["body text", "second"])
  const sel = await t<{ type: string; from: number }>(page, "selection")
  expect(sel.type).toBe("TextSelection")
  await page.keyboard.press("Shift+Home")
  await expect.poll(() =>
    page.evaluate(() => {
      const { from, to } = (globalThis as any).__t.editor.state.selection
      return (globalThis as any).__t.editor.state.doc.textBetween(from, to)
    })
  ).toBe("second")

  // Undo inside the body.
  await page.keyboard.press("End")
  await page.keyboard.press(`${ctrl}+z`)
  json = await calloutJson()
  expect(json.content.map((p: any) => p.content?.[0]?.text)).toEqual(["body"])

  // A chrome button writes the attr back, keeps the body, and leaves the caret in place.
  await body.locator("p").click()
  const before = await t(page, "selection")
  await callout(page).getByTestId("tone-toggle").click()
  await expect(callout(page).getByTestId("tone")).toHaveText("warn")
  expect((await calloutJson()).attrs.tone).toBe("warn")
  expect(await t(page, "selection")).toEqual(before)
  await page.keyboard.type("!")
  expect((await calloutJson()).content[0].content[0].text).toContain("!")
  await expect(body.locator("[data-node-view-content]")).toHaveCount(1)

  // Delete it: no leak.
  await t(page, "remove", "effectCallout")
  await t(page, "allClosed")
  await expect.poll(async () => (await counts(page)).fibers.live).toBe(0)
  const after = await counts(page)
  expect(after.openScopes).toBe(0)
  expect(after.domNodes).toBe(base.domNodes)
  expect(after.listeners).toEqual(base.listeners)
})

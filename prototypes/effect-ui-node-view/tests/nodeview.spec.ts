import { expect, type Page, test } from "@playwright/test"

type Counts = {
  domNodes: number
  editorNodes: number
  nodeViews: number
  listeners: { total: number; connected: number }
  fibers: { started: number; ended: number; live: number }
  openScopes: number
  mounts: number
}

const counts = (page: Page): Promise<Counts> => page.evaluate(() => (globalThis as any).__t.counts())
const card = (page: Page) => page.locator("[data-type='effectCounter']")
const errors: Array<string> = []

test.beforeEach(async ({ page }) => {
  errors.length = 0
  page.on("pageerror", (error) => errors.push(String(error)))
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()))
  await page.goto("/")
  await page.waitForFunction(() => (globalThis as any).__t !== undefined)
})

test.afterEach(() => {
  expect(errors).toEqual([])
})

test("mount, update and unmount with no leak", async ({ page }) => {
  const base = await counts(page)

  await page.evaluate(() => (globalThis as any).__t.insert("first"))
  await expect(card(page).getByTestId("label")).toHaveText("first")
  // Make the card's own state non-default, and mark the nodes, to see a remount.
  await card(page).getByTestId("increment").click()
  await expect(card(page).getByTestId("increment")).toHaveText("Count: 1")
  await page.evaluate(() => {
    ;(document.querySelector("[data-testid='increment']") as any).__marker = "same-node"
    ;(document.querySelector("[data-type='effectCounter']") as any).__marker = "same-dom"
  })
  // The heartbeat Subscription ticks, so the probe sees the sub-tree's live fibers.
  await expect.poll(() => card(page).getByTestId("ticks").textContent().then(Number)).toBeGreaterThan(2)
  const mounted = await counts(page)
  console.log("mounted", JSON.stringify(mounted))
  expect(mounted.mounts).toBe(1)
  expect(mounted.openScopes).toBe(1)
  expect(mounted.fibers.live).toBeGreaterThan(0)

  await page.evaluate(() => (globalThis as any).__t.setLabel("second"))
  await expect(card(page).getByTestId("label")).toHaveText("second")
  const kept = await page.evaluate(() => ({
    button: (document.querySelector("[data-testid='increment']") as any).__marker,
    dom: (document.querySelector("[data-type='effectCounter']") as any).__marker,
    count: document.querySelector("[data-testid='increment']")!.textContent
  }))
  expect(kept).toEqual({ button: "same-node", dom: "same-dom", count: "Count: 1" })
  expect((await counts(page)).mounts).toBe(1)

  await page.evaluate(() => (globalThis as any).__t.remove())
  await page.evaluate(() => (globalThis as any).__t.allClosed())
  const one = await counts(page)
  console.log("base", JSON.stringify(base))
  console.log("after one cycle", JSON.stringify(one))
  expect(one.nodeViews).toBe(0)
  expect(one.openScopes).toBe(0)
  expect(one.domNodes).toBe(base.domNodes)
  expect(one.editorNodes).toBe(base.editorNodes)
  expect(one.listeners).toEqual(base.listeners)
  expect(one.fibers.started).toBeGreaterThan(0)
  await expect.poll(async () => (await counts(page)).fibers.live).toBe(0)

  for (let i = 0; i < 50; i++) {
    await page.evaluate((i) => (globalThis as any).__t.insert(`cycle ${i}`), i)
    await expect(card(page).getByTestId("label")).toHaveText(`cycle ${i}`)
    await expect(card(page).getByTestId("ticks")).not.toHaveText("0")
    await page.evaluate(() => (globalThis as any).__t.remove())
  }
  await page.evaluate(() => (globalThis as any).__t.allClosed())
  await expect.poll(async () => (await counts(page)).fibers.live).toBe(0)
  const fifty = await counts(page)
  console.log("after 50 more cycles", JSON.stringify(fifty))
  expect(fifty.mounts).toBe(51)
  expect(fifty.nodeViews).toBe(0)
  expect(fifty.openScopes).toBe(0)
  expect(fifty.domNodes).toBe(base.domNodes)
  expect(fifty.editorNodes).toBe(base.editorNodes)
  expect(fifty.listeners).toEqual(base.listeners)
  expect(fifty.fibers.live).toBe(0)
  expect(fifty.fibers.started).toBeGreaterThan(one.fibers.started)
})

test("a selection and an editor transaction pass through", async ({ page }) => {
  await page.evaluate(() => (globalThis as any).__t.insert("label"))
  await expect(card(page).getByTestId("label")).toHaveText("label")

  // A NodeSelection on the node.
  await page.evaluate(() => (globalThis as any).__t.selectNode())
  const nodeSel = await page.evaluate(() => (globalThis as any).__t.selection())
  expect(nodeSel.type).toBe("node")
  await expect(card(page)).toHaveClass(/ProseMirror-selectednode/)

  // A press on the card's frame, not a control, selects the node the editor's way.
  await page.evaluate(() => (globalThis as any).__t.caretAt(1))
  await expect(card(page)).not.toHaveClass(/ProseMirror-selectednode/)
  await card(page).click({ position: { x: 3, y: 3 } })
  expect((await page.evaluate(() => (globalThis as any).__t.selection())).type).toBe("node")

  // A transaction from outside reaches the node view, while the node stays selected.
  await page.evaluate(() => (globalThis as any).__t.setLabel("from outside"))
  await expect(card(page).getByTestId("label")).toHaveText("from outside")
  expect((await page.evaluate(() => (globalThis as any).__t.selection())).type).toBe("node")

  // Typing in the paragraphs before and after the node still edits the doc.
  await page.locator(".ProseMirror p").first().click()
  await page.keyboard.press("End")
  await page.keyboard.type(" one")
  await page.locator(".ProseMirror p").last().click()
  await page.keyboard.press("End")
  await page.keyboard.type(" two")
  const doc = await page.evaluate(() => (globalThis as any).__t.doc())
  expect(doc.content.map((n: any) => n.type)).toEqual(["paragraph", "effectCounter", "paragraph"])
  expect(doc.content[0].content[0].text).toBe("before one")
  expect(doc.content[2].content[0].text).toBe("after two")
  expect(doc.content[1].attrs.label).toBe("from outside")
})

test("events reach Effect handlers and the editor keeps its own", async ({ page }) => {
  await page.evaluate(() => (globalThis as any).__t.insert("events"))
  await expect(card(page).getByTestId("label")).toHaveText("events")

  // Caret in the first paragraph, then a click on the inner button.
  await page.locator(".ProseMirror p").first().click()
  await page.keyboard.press("End")
  const before = await page.evaluate(() => (globalThis as any).__t.selection())
  expect(before.type).toBe("TextSelection")
  const button = card(page).getByTestId("increment")
  await button.click()
  await button.click()
  await button.click()
  await expect(button).toHaveText("Count: 3")

  // The inner click left the editor selection and focus alone.
  const after = await page.evaluate(() => (globalThis as any).__t.selection())
  expect(after).toEqual(before)
  expect(await page.evaluate(() => (globalThis as any).__t.editor.view.hasFocus())).toBe(true)

  // The editor's keyboard still works around the node: typing goes where the caret was,
  // ArrowDown from the first paragraph selects the node, ArrowDown again moves past it.
  await page.keyboard.type("!")
  expect(await page.evaluate(() => (globalThis as any).__t.editor.state.doc.child(0).textContent)).toBe("before!")
  await page.keyboard.press("ArrowDown")
  expect((await page.evaluate(() => (globalThis as any).__t.selection())).type).toBe("node")
  await page.keyboard.press("ArrowDown")
  const below = await page.evaluate(() => (globalThis as any).__t.selection())
  expect(below.type).toBe("TextSelection")
  await page.keyboard.type("?")
  expect(await page.evaluate(() => (globalThis as any).__t.text())).toContain("?")

  // Delete with the node selected removes it through the editor's keymap.
  await page.evaluate(() => (globalThis as any).__t.selectNode())
  await page.keyboard.press("Backspace")
  await expect(card(page)).toHaveCount(0)
  // The sub-tree's count stayed in its own Model: it never reached the doc.
  expect(JSON.stringify(await page.evaluate(() => (globalThis as any).__t.doc()))).not.toContain("Count")
})

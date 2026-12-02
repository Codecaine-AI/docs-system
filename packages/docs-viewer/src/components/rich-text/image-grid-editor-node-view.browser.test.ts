// The browser check of the image grid's node view (image-grid-editor-node-view.ts)
// in a real tiptap editor: the authoring controls write the node's blockProps
// in one transaction each, typing in a field stays in the field, and a
// read-only editor hides the controls.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, hasText, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

type GridProps = { images: Array<{ src: string; heading?: string }>; columns: number | "auto" }

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/editor.page.ts") })
}, 60_000)
afterAll(() => check?.close())

test("the grid's controls edit its blockProps, and a read-only editor hides them", async () => {
  const { page, call } = check
  const node = page.locator(".node-docImageGrid")
  const gridProps = async () => (await call<{ blockProps: GridProps }>("attrsOf", "docImageGrid")).blockProps
  await node.locator("summary").click()

  await node.getByLabel("Grid columns").selectOption("3")
  await eventually(gridProps, (props) => props.columns === 3)
  expect(await node.locator(".docs-image-grid").getAttribute("style")).toContain("3")

  const heading = node.locator("fieldset").first().locator("label", { hasText: "Heading" }).locator("input")
  await heading.fill("Before, cropped")
  await eventually(gridProps, (props) => props.images[0]?.heading === "Before, cropped")
  await hasText(node.locator(".docs-image-grid-heading").first(), "Before, cropped")
  // The typing went to the field, not into the doc's text.
  expect(await call("textOf", "docParagraph")).toBe("before")

  await node.getByRole("button", { name: "Move image 2 earlier" }).click()
  await eventually(gridProps, (props) => props.images[0]?.heading === "After")
  await node.getByLabel("New image path").fill("./assets/images/c.png")
  await node.getByRole("button", { name: "Add image" }).click()
  await eventually(gridProps, (props) => props.images.length === 3)
  await node.getByRole("button", { name: "Remove image 3" }).click()
  await eventually(gridProps, (props) => props.images.length === 2)

  // Each image still opens the viewer from the editor.
  await node.locator("button.docs-image-expand-trigger").first().click()
  const viewer = page.locator("dialog.docs-image-dialog")
  await eventually(() => viewer.count(), (count) => count === 1)
  await page.keyboard.press("Escape")
  await eventually(() => viewer.count(), (count) => count === 0)

  await call("setEditable", false)
  await eventually(() => node.locator("details").count(), (count) => count === 0)
  expect(await node.locator("img").count()).toBe(2)
  expect(check.errors).toEqual([])
}, 30_000)

// The browser check of editor-node-view.ts: the code block's node view in a real editor in
// Chromium. Its shell sits around ProseMirror's editable text, its gutter follows typing, its
// language picker writes the node's attrs as one undo step, its notes pair with their lines,
// and destroying the editor leaves no node, listener or fiber.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, hasCount, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/editor.page.ts") })
}, 60_000)
afterAll(() => check?.close())

type Code = { text: string; language: string | null }

test("the node view edits like the code block it draws, and leaves nothing behind", async () => {
  const { page, call } = check
  const base = await call("counts")
  await call("create")
  const gutterLines = page.locator("[data-code-gutter-line]")

  // The shell is chrome around the live text: pre > code holds ProseMirror's contentDOM.
  await hasCount(gutterLines, 2)
  expect(await page.locator("pre code").textContent()).toBe("const a = 1;\nconst b = 2;")
  expect(await page.locator("[data-code-header]").getAttribute("contenteditable")).toBe("false")
  expect(await page.locator('[data-code-gutter-line="2"]').getAttribute("data-annotated")).toBe("true")

  // Typing a new line grows the gutter.
  await call("caretAtCodeEnd")
  // tiptap focuses the editor on the next frame.
  await eventually(() => page.evaluate(() => document.activeElement?.classList.contains("ProseMirror") ?? false), (focused) => focused)
  await page.keyboard.press("Enter")
  await page.keyboard.type("const c = 3;")
  await hasCount(gutterLines, 3)
  expect((await call<Code>("code")).text).toBe("const a = 1;\nconst b = 2;\nconst c = 3;")

  // The picker writes the language, and undo puts it back.
  await page.locator('select[aria-label="Code block language"]').selectOption("rust")
  await eventually(() => call<Code>("code"), (code) => code.language === "rust")
  await call("undo")
  await eventually(() => call<Code>("code"), (code) => code.language === "ts")

  // A note click pins its pair; a second click clears it.
  const note = page.locator('[data-annotation-note="0"]')
  await note.click()
  await eventually(() => page.locator('[data-code-annotation-row="0"]').getAttribute("data-active"), (now) => now === "true")
  await note.click()
  await eventually(() => page.locator('[data-code-annotation-row="0"]').getAttribute("data-active"), (now) => now === null)

  await call("destroy")
  expect(await call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

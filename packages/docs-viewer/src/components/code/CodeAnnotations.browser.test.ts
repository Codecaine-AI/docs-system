// The browser check of CodeAnnotations.ts: the PlaceNotes mount puts the notes beside the code
// or under their lines from the block's real width and the code font's real widths, follows a
// resize, lifts each note level with its first line, and the block's LinkGroup lights and pins
// pairs from a real pointer and keyboard. Unmount leaves no node or listener.
import { afterAll, afterEach, beforeAll, expect, test } from "bun:test"
import { join } from "node:path"
import { eventually, hasCount, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

// What the page's Tailwind classes would lay out: the code | notes grid and the line rows.
const css = `body { margin: 0; font: 16px system-ui; }
#root { width: 900px; }
pre { margin: 0; font: 13px/21px monospace; }
[data-code-body] { display: grid; grid-template-columns: minmax(0, 1fr) 280px; align-items: start; }
[data-code-line] { display: grid; grid-template-columns: 40px 1fr; min-height: 21px; }
[data-code-notes] { display: flex; flex-direction: column; }
[data-annotation-note] { display: block; text-align: left; font: 13px/18px system-ui; }`

const CODE = ["const a = 1;", "const b = 2;", "const c = a + b;", "console.log(c);", "export { c };"].join("\n")
const ANNOTATIONS = [{ lines: "1", note: "First." }, { lines: "4-5", label: "Out", note: "Prints and exports." }]

let check: BrowserCheck
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/annotations.page.ts"), css })
}, 60_000)
afterAll(() => check?.close())
afterEach(() => check.reload())

const placement = () =>
  check.page.evaluate(() => (document.querySelector("[data-code-notes]") ? "beside" : document.querySelector("[data-code-note-row]") ? "inline" : "none"))

test("a wide block keeps its notes beside the code, each level with its first line, and a narrow one puts them under their lines", async () => {
  const base = await check.call("counts")
  await check.call("mount", { id: "c", language: "ts", code: CODE, annotations: ANNOTATIONS })
  await eventually(placement, (now) => now === "beside")
  // The second note explains lines 4-5: it is lifted to line 4, below the first note.
  await eventually(() => check.call<Array<string>>("alignment"), (margins) => margins.length === 2 && margins[1] !== "")
  const [noteTop, lineTop] = await check.page.evaluate(() => [
    document.querySelector<HTMLElement>('[data-annotation-note="1"]')!.getBoundingClientRect().top,
    document.querySelector<HTMLElement>('[data-code-line="4"]')!.getBoundingClientRect().top,
  ])
  expect(Math.abs((noteTop ?? 0) - (lineTop ?? 0))).toBeLessThan(1)

  // Narrower than 760px: each note sits under the last line it explains.
  await check.call("setWidth", 600)
  await eventually(placement, (now) => now === "inline")
  const order = await check.page.evaluate(() =>
    Array.from(document.querySelector("pre")!.children).map((row) => row.getAttribute("data-code-line") ?? `note ${row.getAttribute("data-code-note-row")}`)
  )
  expect(order).toEqual(["1", "note 1", "2", "3", "4", "5", "note 5"])
  // Wide again: back beside the code.
  await check.call("setWidth", 900)
  await eventually(placement, (now) => now === "beside")

  await check.call("unmount")
  expect(await check.call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

test("a line too wide for the column beside the notes puts them under their lines, even in a wide block", async () => {
  await check.call("mount", { id: "c", language: "ts", code: `// ${"日".repeat(50)}\n${CODE}`, annotations: ANNOTATIONS })
  await eventually(placement, (now) => now === "inline")
  expect(check.errors).toEqual([])
}, 30_000)

test("a pointer on a note lights its lines, a click pins them, and Escape or a press outside clears the pin", async () => {
  const { page } = check
  const base = await check.call("counts")
  await check.call("mount", { id: "c", language: "ts", code: CODE, annotations: ANNOTATIONS })
  const line = (n: number) => page.locator(`[data-code-line="${n}"]`)
  const note = page.locator('[data-annotation-note="1"]')
  const attr = (locator: ReturnType<typeof line>, name: string, value: string | null) =>
    eventually(() => locator.getAttribute(name), (now) => now === value)

  await note.hover()
  await attr(line(4), "data-lit", "true")
  await attr(line(5), "data-lit", "true")
  await page.mouse.move(890, 400)
  await attr(line(4), "data-lit", null)

  await note.click()
  await attr(line(5), "data-pinned", "true")
  await page.keyboard.press("Escape")
  await attr(line(5), "data-pinned", null)

  // A click on an annotated line pins its pair; a press outside every target clears it.
  await line(1).click()
  await attr(page.locator('[data-annotation-note="0"]'), "data-pinned", "true")
  await page.mouse.click(890, 400)
  await attr(page.locator('[data-annotation-note="0"]'), "data-pinned", null)

  // Keyboard: an annotated line is a tab stop, focus lights it and Enter pins it.
  await line(4).focus()
  await attr(note, "data-lit", "true")
  await page.keyboard.press("Enter")
  await attr(note, "data-pinned", "true")
  await hasCount(page.locator("[data-pinned='true']"), 3)

  await check.call("unmount")
  expect(await check.call("counts")).toEqual(base)
  expect(check.errors).toEqual([])
}, 30_000)

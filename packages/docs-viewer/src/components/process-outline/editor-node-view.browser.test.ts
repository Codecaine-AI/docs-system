// The browser check of editor-node-view.ts: ProcessOutlineNodeView in a real tiptap editor
// in Chromium. It proves the EditOutline and HoldRangeSelection mounts and the island's
// EditLine mount with real pointer and keyboard input: a click lands the caret on the
// clicked character, typing renders nothing until the debounce, keys reshape the tree,
// typing right after Enter lands in the new line, a drag selects a line range that copies
// and deletes, undo goes through the editor's history, and unmounting leaves no DOM node,
// listener, timer or fiber behind.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import type { ProcessOutlineStep } from "@codecaine-ai/docs-model"
import type { Page } from "playwright"
import { eventually, hasText, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

const TREE: ProcessOutlineStep[] = [
  {
    text: "Root",
    steps: [
      { text: "Phase A", steps: [{ text: "Deep with a `chip`" }, { text: "a clarification", kind: "note" }] },
      { text: "Phase B" },
    ],
  },
  { text: "Second root" },
]

type Counts = { nodes: number; listeners: { total: number; connected: number }; timers: number; fibers: number }

const css = `body { font: 16px system-ui; margin: 24px; } .ProseMirror { outline: none; }`

describe("ProcessOutlineNodeView in a real editor", () => {
  let check: BrowserCheck
  let page: Page
  const call = <A = unknown>(name: string, ...args: ReadonlyArray<unknown>) => check.call<A>(name, ...args)
  const line = (path: string) => page.locator(`[data-process-outline-step="${path}"]`)
  const steps = () => call<ProcessOutlineStep[]>("steps")
  const texts = async () => (await steps()).map((step) => step.text)
  const phases = async () => ((await steps())[0]?.steps ?? []).map((step) => step.text)
  const editing = (path: string) =>
    eventually(() => line(path).getAttribute("data-process-outline-step-editing"), (value) => value === "true")

  beforeAll(async () => {
    check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/editor-node-view.page.ts"), css })
    page = check.page
  }, 60_000)
  afterAll(() => check?.close())
  beforeEach(async () => {
    check.errors.length = 0
    await check.reload()
    await call("mount", TREE)
    await hasText(line("1"), "Second root")
  })
  afterEach(() => {
    expect(check.errors).toEqual([])
  })

  test("a click lands the caret on the clicked character, with the island's text in its first frame", async () => {
    await call("watchIslandPaint")
    const box = (await line("0.1").boundingBox())!
    // "Phase B": a point a little past the middle of the line.
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height / 2)
    await editing("0.1")
    const caret = await eventually(() => call<{ path: string; offset: number | null; focused: boolean } | null>("caret"), (value) => value?.focused === true)
    expect(caret?.path).toBe("0.1")
    expect(caret!.offset).toBeGreaterThan(0)
    expect(caret!.offset).toBeLessThan("Phase B".length)
    // The island never paints empty.
    expect(await call<Array<string | null>>("islandPaint")).toEqual(["Phase B"])
  }, 30_000)

  test("typing renders nothing until the debounce, then commits one text change", async () => {
    await line("1").click({ position: { x: 400, y: 5 }, force: true })
    await editing("1")
    await call("watchRenders")
    await page.keyboard.type(" typed fast")
    expect(await call<number>("renders")).toBe(0)
    expect(await texts()).toEqual(["Root", "Second root"])
    await eventually(texts, (value) => value[1] === "Second root typed fast")
  }, 30_000)

  test("keys reshape the tree, and typing right after Enter lands in the new line", async () => {
    await line("1").click({ position: { x: 400, y: 5 }, force: true })
    await editing("1")
    await page.keyboard.press("End")
    await page.keyboard.press("Enter")
    await page.keyboard.type("next")
    await eventually(texts, (value) => JSON.stringify(value) === JSON.stringify(["Root", "Second root", "next"]))

    // Tab nests the new line under "Second root"; Shift+Tab lifts it back.
    await page.keyboard.press("Tab")
    await eventually(steps, (value) => value.length === 2 && value[1]?.steps?.[0]?.text === "next")
    await page.keyboard.press("Shift+Tab")
    await eventually(texts, (value) => JSON.stringify(value) === JSON.stringify(["Root", "Second root", "next"]))

    // `> ` at the start of a step turns it into a note.
    await page.keyboard.press("Home")
    await page.keyboard.type("> ")
    await eventually(steps, (value) => value[2]?.kind === "note" && value[2].text === "next")
  }, 30_000)

  test("undo after typing goes through the editor's history", async () => {
    await line("1").click({ position: { x: 400, y: 5 }, force: true })
    await editing("1")
    await page.keyboard.type("!")
    await page.keyboard.press("ControlOrMeta+z")
    // The pending text commits first, so the undo has that commit to take back.
    await eventually(texts, (value) => value[1] === "Second root")
    await page.keyboard.press("ControlOrMeta+Shift+z")
    await eventually(texts, (value) => value[1] === "Second root!")
  }, 30_000)

  test("a drag across lines selects a range that copies, and Delete removes it", async () => {
    const from = (await line("0.0").boundingBox())!
    const to = (await line("0.1").boundingBox())!
    await page.mouse.move(from.x + 4, from.y + from.height / 2)
    await page.mouse.down()
    await page.mouse.move(to.x + 4, to.y + to.height / 2, { steps: 4 })
    await page.mouse.up()
    const selected = page.locator('[data-process-outline-step-selected="true"]')
    await eventually(() => selected.count(), (count) => count === 4)
    expect(await page.locator("[data-process-outline-range]").evaluate((holder) => holder === document.activeElement)).toBe(true)

    expect(await call<string>("copy")).toBe(["Phase A", "     -> Deep with a `chip`", "     > a clarification", "Phase B"].join("\n"))

    await page.keyboard.press("Delete")
    await eventually(steps, (value) => JSON.stringify(value) === JSON.stringify([{ text: "Root", steps: [] }, { text: "Second root" }]))
    // The caret lands on the line above the range.
    await editing("0")
  }, 30_000)

  test("Escape leaves the line and gives the editor focus", async () => {
    await line("1").click({ position: { x: 400, y: 5 }, force: true })
    await editing("1")
    await page.keyboard.press("Escape")
    await eventually(() => line("1").getAttribute("data-process-outline-step-editing"), (value) => value === "false")
    await eventually(() => call<boolean>("editorHasFocus"), (value) => value)
  }, 30_000)

  test("mount, edit and unmount leave no DOM node, listener, timer or fiber", async () => {
    await call("destroy")
    await check.reload()
    const base = await call<Counts>("counts")
    for (let round = 0; round < 3; round += 1) {
      await call("mount", TREE)
      await hasText(line("1"), "Second root")
      await line("1").click({ position: { x: 400, y: 5 }, force: true })
      await editing("1")
      await page.keyboard.type("x")
      await page.keyboard.press("Shift+ArrowUp")
      await eventually(() => page.locator("[data-process-outline-range]").count(), (count) => count === 1)
      await call("destroy")
      await eventually(() => call<Counts>("counts"), (now) => JSON.stringify(now) === JSON.stringify(base))
    }
  }, 60_000)
})

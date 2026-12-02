// The browser check of EffectUiNodeView (effect-ui-node-view.ts): an Effect UI component
// inside a ProseMirror node view, in Chromium.
//
// It proves: mount, update without remount, and unmount with no DOM node, listener, Scope or
// fiber left; selections and outside transactions pass through; clicks reach Effect handlers;
// attrs write back in one transaction with undo and redo; bad attrs show a fallback; a node
// with editable content keeps its body in ProseMirror; one runtime per editor; the defaults
// match tiptap's React node views; and one React-hosted editor holds React and Effect UI
// node views together.
import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, test } from "bun:test"
import { join } from "node:path"
import type { Locator, Page } from "playwright"
import { eventually, hasCount, hasText, openBrowserCheck, type BrowserCheck } from "../../effect-ui/testing/browser-check"

type Counts = {
  domNodes: number
  editorNodes: number
  nodeViews: number
  listeners: { total: number; connected: number }
  fibers: { started: number; ended: number; live: number }
  openScopes: number
  mounts: number
  liveViews: number
}
type Selection = { type: string; from: number; to: number; json: unknown }
type DocJson = { content: Array<{ type: string; attrs?: Record<string, unknown>; content?: Array<{ content?: Array<{ text: string }>; text?: string }> }> }

const css = `body { font: 16px system-ui; margin: 24px; }
.ProseMirror { border: 1px solid #999; padding: 8px; outline: none; }
[data-type], .react-renderer { border: 1px dashed #66a; padding: 6px; margin: 4px 0; }
.ProseMirror-selectednode { outline: 2px solid #36f; }`

const ctrl = "ControlOrMeta"
const testId = (scope: Locator, id: string) => scope.locator(`[data-testid='${id}']`)
const hasClass = (locator: Locator, name: string, present: boolean) =>
  eventually(() => locator.getAttribute("class"), (value) => (value ?? "").split(" ").includes(name) === present)

describe("an Effect UI node view in a plain editor", () => {
  let check: BrowserCheck
  let page: Page
  const call = <A = unknown>(name: string, ...args: ReadonlyArray<unknown>) => check.call<A>(name, ...args)
  const counts = () => call<Counts>("counts")
  const card = () => page.locator("[data-type='effectCounter']")
  const callout = () => page.locator("[data-type='effectCallout']")
  const noLiveFibers = () => eventually(counts, (value) => value.fibers.live === 0)
  // ProseMirror reads the DOM selection after a click or a key, on the browser's selectionchange.
  const settledSelection = async (): Promise<Selection> => {
    let last = await call<Selection>("selection")
    for (;;) {
      await page.waitForTimeout(80)
      const next = await call<Selection>("selection")
      if (JSON.stringify(next) === JSON.stringify(last)) return next
      last = next
    }
  }

  beforeAll(async () => {
    check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/nodeview.page.ts"), css })
    page = check.page
  }, 60_000)
  afterAll(() => check?.close())
  // Every test starts from a fresh document and fails on a page error or a console error.
  beforeEach(async () => {
    check.errors.length = 0
    await check.reload()
  })
  afterEach(() => {
    expect(check.errors).toEqual([])
  })

  test("mount, update and unmount with no leak", async () => {
    const base = await counts()

    await call("insert", "first")
    await hasText(testId(card(), "label"), "first")
    // Make the card's own state non-default, and mark the nodes, to see a remount.
    await testId(card(), "increment").click()
    await hasText(testId(card(), "increment"), "Count: 1")
    await call("mark")
    // The heartbeat Subscription ticks, so the probe sees the sub-tree's live fibers.
    await eventually(() => testId(card(), "ticks").textContent().then(Number), (ticks) => ticks > 2)
    const mounted = await counts()
    expect(mounted.mounts).toBe(1)
    expect(mounted.openScopes).toBe(1)
    expect(mounted.fibers.live).toBeGreaterThan(0)

    await call("setLabel", "second")
    await hasText(testId(card(), "label"), "second")
    expect(await call("marks")).toEqual({ button: "same-node", dom: "same-dom", count: "Count: 1" })
    expect((await counts()).mounts).toBe(1)

    await call("remove")
    await call("allClosed")
    const one = await counts()
    expect(one.nodeViews).toBe(0)
    expect(one.openScopes).toBe(0)
    expect(one.domNodes).toBe(base.domNodes)
    expect(one.editorNodes).toBe(base.editorNodes)
    expect(one.listeners).toEqual(base.listeners)
    expect(one.fibers.started).toBeGreaterThan(0)
    await noLiveFibers()

    for (let i = 0; i < 50; i++) {
      await call("insert", `cycle ${i}`)
      await hasText(testId(card(), "label"), `cycle ${i}`)
      await eventually(() => testId(card(), "ticks").textContent(), (ticks) => ticks !== "0")
      await call("remove")
    }
    await call("allClosed")
    const fifty = await noLiveFibers()
    expect(fifty.mounts).toBe(51)
    expect(fifty.nodeViews).toBe(0)
    expect(fifty.openScopes).toBe(0)
    expect(fifty.liveViews).toBe(0)
    expect(fifty.domNodes).toBe(base.domNodes)
    expect(fifty.editorNodes).toBe(base.editorNodes)
    expect(fifty.listeners).toEqual(base.listeners)
    expect(fifty.fibers.started).toBeGreaterThan(one.fibers.started)
  }, 60_000)

  test("a selection and an editor transaction pass through", async () => {
    await call("insert", "label")
    await hasText(testId(card(), "label"), "label")

    // A NodeSelection on the node.
    await call("selectNode")
    expect((await call<Selection>("selection")).type).toBe("node")
    await hasClass(card(), "ProseMirror-selectednode", true)

    // A press on the card's frame, not a control, selects the node the editor's way.
    await call("caretAt", 1)
    await hasClass(card(), "ProseMirror-selectednode", false)
    await card().click({ position: { x: 3, y: 3 } })
    expect((await call<Selection>("selection")).type).toBe("node")

    // A transaction from outside reaches the node view, while the node stays selected.
    await call("setLabel", "from outside")
    await hasText(testId(card(), "label"), "from outside")
    expect((await call<Selection>("selection")).type).toBe("node")

    // Typing in the paragraphs before and after the node still edits the doc.
    await page.locator(".ProseMirror p").first().click()
    await page.keyboard.press("End")
    await page.keyboard.type(" one")
    await page.locator(".ProseMirror p").last().click()
    await page.keyboard.press("End")
    await page.keyboard.type(" two")
    const doc = await call<DocJson>("doc")
    expect(doc.content.map((node) => node.type)).toEqual(["paragraph", "effectCounter", "paragraph"])
    expect(doc.content[0]?.content?.[0]?.text).toBe("before one")
    expect(doc.content[2]?.content?.[0]?.text).toBe("after two")
    expect(doc.content[1]?.attrs?.["label"]).toBe("from outside")
  }, 30_000)

  test("events reach Effect handlers and the editor keeps its own", async () => {
    await call("insert", "events")
    await hasText(testId(card(), "label"), "events")

    // Caret in the first paragraph, then a click on the inner button.
    await page.locator(".ProseMirror p").first().click()
    await page.keyboard.press("End")
    const before = await settledSelection()
    expect(before.type).toBe("TextSelection")
    const button = testId(card(), "increment")
    await button.click()
    await button.click()
    await button.click()
    await hasText(button, "Count: 3")

    // With "keep-editor-focus", the inner click left the editor selection and focus alone.
    expect(await settledSelection()).toEqual(before)
    expect(await call("hasFocus")).toBe(true)

    // The editor's keyboard still works around the node: typing goes where the caret was,
    // ArrowDown from the first paragraph selects the node, ArrowDown again moves past it.
    await page.keyboard.type("!")
    expect(await call("firstText")).toBe("before!")
    await page.keyboard.press("ArrowDown")
    expect((await call<Selection>("selection")).type).toBe("node")
    await page.keyboard.press("ArrowDown")
    expect((await call<Selection>("selection")).type).toBe("TextSelection")
    await page.keyboard.type("?")
    expect(await call<string>("text")).toContain("?")

    // Delete with the node selected removes it through the editor's keymap.
    await call("selectNode")
    await page.keyboard.press("Backspace")
    await hasCount(card(), 0)
    // The sub-tree's count stayed in its own Model: it never reached the doc.
    expect(JSON.stringify(await call("doc"))).not.toContain("Count")
  }, 30_000)

  test("the sub-tree writes its attrs back through an editor transaction, with undo and redo", async () => {
    await call("insert", "draft")
    await hasText(testId(card(), "label"), "draft")
    await testId(card(), "increment").click()

    // Focus the editor in the paragraph after the node, so undo and redo keys reach it.
    await page.locator(".ProseMirror p").last().click()
    const rename = testId(card(), "rename")
    await rename.click()
    await hasText(testId(card(), "label"), "draft!")
    await rename.click()
    await hasText(testId(card(), "label"), "draft!!")
    const attr = async () => (await call<DocJson>("doc")).content[1]?.attrs?.["label"]
    expect(await attr()).toBe("draft!!")

    // With `ownUndoStep`, each write is its own undo step. The card is not remounted: its count stays.
    await page.keyboard.press(`${ctrl}+z`)
    await hasText(testId(card(), "label"), "draft!")
    expect(await attr()).toBe("draft!")
    await page.keyboard.press(`${ctrl}+z`)
    await hasText(testId(card(), "label"), "draft")
    await page.keyboard.press(`${ctrl}+Shift+z`)
    await hasText(testId(card(), "label"), "draft!")
    await call("redo")
    await hasText(testId(card(), "label"), "draft!!")
    await hasText(testId(card(), "increment"), "Count: 1")
    expect((await counts()).mounts).toBe(1)
  }, 30_000)

  test("a bad attr shows the fallback view and logs a tagged error, and the editor never throws", async () => {
    // Bad on insert.
    await call("insert", 42)
    await testId(card(), "node-view-fallback").waitFor()
    expect(await call("decodeErrors")).toEqual([{ _tag: "NodeAttrsDecodeError", node: "effectCounter", attrs: { label: 42 } }])

    // Good again through a transaction: the same mount leaves the fallback.
    await call("setLabel", "fixed")
    await hasText(testId(card(), "label"), "fixed")
    await hasCount(testId(card(), "node-view-fallback"), 0)

    // Bad on update.
    await call("setLabel", { not: "a string" })
    await testId(card(), "node-view-fallback").waitFor()
    expect(await call<Array<unknown>>("decodeErrors")).toHaveLength(2)
    expect((await counts()).mounts).toBe(1)

    // The editor still edits around it.
    await page.locator(".ProseMirror p").first().click()
    await page.keyboard.press("End")
    await page.keyboard.type(" ok")
    expect(await call<string>("text")).toContain("before ok")
  }, 30_000)

  test("a contentDOM node: ProseMirror keeps the body, Effect UI draws the chrome", async () => {
    const base = await counts()
    await call("insertCallout", "info", "body")
    const body = testId(callout(), "callout-body")
    // NodeViewContent placed the contentDOM in the chrome's body element, with tiptap's markers.
    await hasText(body.locator("[data-node-view-content] > [data-node-view-content-react] p"), "body")
    await hasText(testId(callout(), "tone"), "info")

    // Typing, Enter and selection inside the body.
    await body.locator("p").click()
    await page.keyboard.press("End")
    await page.keyboard.type(" text")
    await page.keyboard.press("Enter")
    await page.keyboard.type("second")
    const calloutJson = async () => (await call<DocJson>("doc")).content[1]!
    let json = await calloutJson()
    expect(json.type).toBe("effectCallout")
    expect(json.content?.map((p) => p.content?.[0]?.text)).toEqual(["body text", "second"])
    expect((await call<Selection>("selection")).type).toBe("TextSelection")
    await page.keyboard.press("Shift+Home")
    await eventually(() => call<string>("selectedText"), (text) => text === "second")

    // Undo inside the body.
    await page.keyboard.press("End")
    await page.keyboard.press(`${ctrl}+z`)
    json = await calloutJson()
    expect(json.content?.map((p) => p.content?.[0]?.text)).toEqual(["body"])

    // A chrome button writes the attr back, keeps the body, and leaves the caret in place.
    await body.locator("p").click()
    const before = await settledSelection()
    await testId(callout(), "tone-toggle").click()
    await hasText(testId(callout(), "tone"), "warn")
    expect((await calloutJson()).attrs?.["tone"]).toBe("warn")
    expect(await settledSelection()).toEqual(before)
    await page.keyboard.type("!")
    expect((await calloutJson()).content?.[0]?.content?.[0]?.text).toContain("!")
    await hasCount(body.locator("[data-node-view-content]"), 1)

    // Delete it: no leak.
    await call("remove", "effectCallout")
    await call("allClosed")
    const after = await noLiveFibers()
    expect(after.openScopes).toBe(0)
    expect(after.domNodes).toBe(base.domNodes)
    expect(after.listeners).toEqual(base.listeners)
  }, 30_000)

  test("100 nodes start on one runtime per editor", async () => {
    const median = (xs: Array<number>) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!
    // Warm both paths once.
    await call("timeStart", "plainCounter")
    await call("timeStart", "effectCounter")
    const plain: Array<number> = []
    const effect: Array<number> = []
    for (let i = 0; i < 5; i++) {
      plain.push(await call<number>("timeStart", "plainCounter"))
      effect.push(await call<number>("timeStart", "effectCounter"))
    }
    console.log("100-node start", JSON.stringify({ plainMs: median(plain), effectMs: median(effect) }))

    // One runtime for 600 node views: the editor's Layer was built once.
    expect(await call("builds")).toBe(1)
    expect(median(effect)).toBeLessThan(1000)

    await call("allClosed")
    const after = await noLiveFibers()
    expect(after.openScopes).toBe(0)
    expect(after.liveViews).toBe(0)
  }, 60_000)

  test("the defaults are what tiptap's React node views did", async () => {
    const view = page.locator(".react-renderer.node-defaultCounter")
    await call("insert", "plain", "defaultCounter")
    await hasText(testId(view, "label"), "plain")
    // The node view's own element has tiptap's classes and is not editable.
    expect(await view.getAttribute("contenteditable")).toBe("false")

    // A press on a button moves focus to the button, as it did with React.
    await page.locator(".ProseMirror p").first().click()
    await testId(view, "increment").click()
    await hasText(testId(view, "increment"), "Count: 1")
    expect(await call("hasFocus")).toBe(false)
    // The component asks the editor to take focus back.
    await testId(view, "focus-editor").click()
    await eventually(() => call<boolean>("hasFocus"), (focused) => focused)

    // Two writes close together are one undo step, as with `updateAttributes`.
    await call("closeHistory")
    await testId(view, "rename").click()
    await testId(view, "rename").click()
    await hasText(testId(view, "label"), "plain!!")
    await call("undo")
    await hasText(testId(view, "label"), "plain")

    // `editable` and the node-view context reach the component as props, with no remount.
    await hasText(testId(view, "editable"), "editable")
    await hasText(testId(view, "context"), "no context")
    await call("setEditable", false)
    await hasText(testId(view, "editable"), "read-only")
    await call("setContext", "/assets")
    await hasText(testId(view, "context"), "/assets/asset")
    await hasText(testId(view, "increment"), "Count: 1")
    expect((await counts()).mounts).toBe(1)
  }, 30_000)
})

describe("React and Effect UI node views in one React-hosted editor", () => {
  type MixedCounts = Omit<Counts, "editorNodes" | "liveViews">
  let check: BrowserCheck
  let page: Page
  const call = <A = unknown>(name: string, ...args: ReadonlyArray<unknown>) => check.call<A>(name, ...args)
  const counts = () => call<MixedCounts>("counts")

  beforeAll(async () => {
    check = await openBrowserCheck({ page: join(import.meta.dir, "__browser__/mixed.page.tsx"), css })
    page = check.page
  }, 60_000)
  afterAll(() => check?.close())

  test("one editor holds a ReactNodeViewRenderer node and an EffectUiNodeView node", async () => {
    await eventually(() => call<boolean>("ready"), (ready) => ready)
    const base = await counts()
    const baseList = await call<Array<string>>("connectedListeners")
    const effectCard = page.locator("[data-type='effectCounter']")
    const reactCard = page.locator("[data-type='reactCounter']")

    await call("insert", "reactCounter", "react")
    await call("insert", "effectCounter", "effect")
    await hasText(testId(reactCard, "label"), "react")
    await hasText(testId(effectCard, "label"), "effect")

    // Both handle their own clicks, and both write back to the doc.
    await testId(reactCard, "increment").click()
    await testId(effectCard, "increment").click()
    await testId(effectCard, "increment").click()
    await hasText(testId(reactCard, "increment"), "Count: 1")
    await hasText(testId(effectCard, "increment"), "Count: 2")
    await testId(reactCard, "rename").click()
    await testId(effectCard, "rename").click()
    await hasText(testId(reactCard, "label"), "react!")
    await hasText(testId(effectCard, "label"), "effect!")
    const types = (await call<DocJson>("doc")).content.map((node) => [node.type, node.attrs?.["label"]])
    expect(types).toEqual([["paragraph", undefined], ["effectCounter", "effect!"], ["reactCounter", "react!"], ["paragraph", undefined]])

    // Transactions from outside reach both.
    await call("setLabel", "reactCounter", "outside r")
    await call("setLabel", "effectCounter", "outside e")
    await hasText(testId(reactCard, "label"), "outside r")
    await hasText(testId(effectCard, "label"), "outside e")

    // Typing still edits the doc.
    await page.locator(".ProseMirror p").first().click()
    await page.keyboard.press("End")
    await page.keyboard.type(" typed")
    expect((await call<DocJson>("doc")).content[0]?.content?.[0]?.text).toBe("before typed")

    // Delete both: back to the counts before.
    await call("remove", "reactCounter")
    await call("remove", "effectCounter")
    await call("allClosed")
    const removed = await eventually(counts, (value) => value.fibers.live === 0)
    expect(removed.nodeViews).toBe(0)
    expect(removed.openScopes).toBe(0)
    expect(removed.domNodes).toBe(base.domNodes)
    expect(removed.listeners.connected).toBe(base.listeners.connected)
    // React adds its event listeners to each portal container and never removes them. Those
    // containers are detached and collectable. Nothing else may hold a listener.
    const onlyReact = async () => {
      const detached = await call<Array<{ target: string; count: number }>>("detachedTargets")
      return {
        notReact: detached.filter((entry) => !entry.target.includes("react-renderer")),
        reactListeners: detached.reduce((sum, entry) => sum + entry.count, 0),
      }
    }
    const afterDelete = await onlyReact()
    expect(afterDelete.notReact).toEqual([])
    expect(removed.listeners.total).toBe(base.listeners.total + afterDelete.reactListeners)

    // Unmount the React app with an Effect UI node still in it: the editor and its runtime go.
    await call("insert", "effectCounter", "left in")
    await call("insert", "reactCounter", "left in")
    await hasText(testId(effectCard, "label"), "left in")
    expect(await call("unmountApp")).toEqual({ destroyed: true, disposed: true })
    await call("allClosed")
    const gone = await eventually(counts, (value) => value.fibers.live === 0)
    const preApp = await call<{ domNodes: number }>("preApp")
    expect(gone.openScopes).toBe(0)
    expect(gone.mounts).toBe(2)
    expect(gone.nodeViews).toBe(0)
    expect(gone.domNodes).toBe(preApp.domNodes)
    // What stays connected is only on window and document, and was there before: Playwright's
    // probes and React's one document selectionchange. ProseMirror's selectionchange is gone.
    const left = await call<Array<string>>("connectedListenersOutsideRoot")
    expect(left.filter((entry) => !entry.startsWith("window ") && !entry.startsWith("document "))).toEqual([])
    const baseGlobal = baseList.filter((entry) => entry.startsWith("window ") || entry.startsWith("document "))
    const selectionchange = (entries: Array<string>) => entries.filter((entry) => entry === "document selectionchange").length
    expect(selectionchange(left)).toBe(selectionchange(baseGlobal) - 1)
    expect(left.filter((entry) => entry !== "document selectionchange")).toEqual(
      baseGlobal.filter((entry) => entry !== "document selectionchange"),
    )
    expect((await onlyReact()).notReact).toEqual([])
    expect(check.errors).toEqual([])
  }, 60_000)
})

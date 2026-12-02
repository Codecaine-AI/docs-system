// The page of editor-node-view.browser.test.ts: one tiptap editor whose process outline
// node draws with ProcessOutlineNodeView, wired the way node-views.ts wires it.
import type { ProcessOutlineStep } from "@codecaine-ai/docs-model"
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { fiberCounts, listenerCounts, timerCount } from "../../../effect-ui/testing/probes"
import { DocAtomAttrs } from "../../../editor/views/atom-node-view"
import * as EffectUiNodeView from "../../../editor/views/effect-ui-node-view"
import { baseKit, hostLayer } from "../../../editor/views/__browser__/host"
import { ProcessOutlineNodeView } from "../editor-node-view"
import { DocProcessOutline } from "../editor-nodes"
import { readStepsFromProps } from "../editor/outline-edit"

const DocProcessOutlineWithView = DocProcessOutline.extend({
  addNodeView() {
    return EffectUiNodeView.make({ name: DocProcessOutline.name, attrs: DocAtomAttrs, component: ProcessOutlineNodeView })
  },
})

let editor: Editor | undefined

const outline = () => document.querySelector<HTMLElement>("[data-process-outline-editing]")
const island = () => document.querySelector<HTMLElement>('[data-process-outline-step-editing="true"]')

const api = {
  mount: (steps: ProcessOutlineStep[]) => {
    editor = new Editor({
      element: document.getElementById("root"),
      extensions: [
        StarterKit.configure(baseKit()),
        EffectUiNodeView.EffectUiRuntime.configure({ layer: hostLayer, context: {} }),
        DocProcessOutlineWithView,
      ],
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "before" }] },
          { type: "docProcessOutline", attrs: { blockId: "po-1", blockProps: { steps } } },
          { type: "paragraph", content: [{ type: "text", text: "after" }] },
        ],
      },
    })
  },
  destroy: () => {
    editor?.destroy()
    editor = undefined
  },
  /** The step tree the editor's document holds now. */
  steps: (): ProcessOutlineStep[] => {
    let props: Record<string, unknown> = {}
    editor?.state.doc.descendants((node) => {
      if (node.type.name === "docProcessOutline") props = node.attrs.blockProps as Record<string, unknown>
      return true
    })
    return readStepsFromProps(props)
  },
  editorHasFocus: () => editor?.view.hasFocus() ?? false,
  /** The focused island's path and caret offset, read from the live selection. */
  caret: () => {
    const element = island()
    const selection = window.getSelection()
    if (!element || !selection || selection.rangeCount === 0) return null
    const range = selection.getRangeAt(0)
    if (!element.contains(range.startContainer)) return { path: element.getAttribute("data-process-outline-step"), offset: null }
    const probe = document.createRange()
    probe.selectNodeContents(element)
    probe.setEnd(range.startContainer, range.startOffset)
    return { path: element.getAttribute("data-process-outline-step"), offset: probe.toString().length, focused: document.activeElement === element }
  },
  /**
   * Records, for the next island that appears, its text at the first animation frame
   * after it is inserted: what the user would see painted.
   */
  watchIslandPaint: () => {
    const seen: Array<string | null> = []
    const observer = new MutationObserver(() => {
      const element = island()
      if (!element || (element as unknown as { __watched?: boolean }).__watched) return
      ;(element as unknown as { __watched?: boolean }).__watched = true
      requestAnimationFrame(() => seen.push(element.textContent))
    })
    observer.observe(document.getElementById("root")!, { childList: true, subtree: true })
    ;(globalThis as unknown as { __paint: { seen: typeof seen; observer: MutationObserver } }).__paint = { seen, observer }
  },
  islandPaint: async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const paint = (globalThis as unknown as { __paint: { seen: Array<string | null>; observer: MutationObserver } }).__paint
    paint.observer.disconnect()
    return paint.seen
  },
  /** Counts DOM mutations inside the outline but outside the focused island, from now on. */
  watchRenders: () => {
    const root = outline()!
    const state = { count: 0 }
    const observer = new MutationObserver((records) => {
      const current = island()
      for (const record of records) if (!current?.contains(record.target)) state.count += 1
    })
    observer.observe(root, { childList: true, subtree: true, attributes: true, characterData: true })
    ;(globalThis as unknown as { __renders: { state: typeof state; observer: MutationObserver } }).__renders = { state, observer }
  },
  renders: () => {
    const renders = (globalThis as unknown as { __renders: { state: { count: number }; observer: MutationObserver } }).__renders
    renders.observer.disconnect()
    return renders.state.count
  },
  /** Copies (or cuts) with the browser's own clipboard event and returns what the outline wrote to the clipboard. */
  copy: (command: "copy" | "cut" = "copy") => {
    let text: string | null = null
    const setData = DataTransfer.prototype.setData
    DataTransfer.prototype.setData = function(this: DataTransfer, format: string, data: string) {
      if (format === "text/plain") text = data
      return setData.call(this, format, data)
    }
    document.execCommand(command)
    DataTransfer.prototype.setData = setData
    return text
  },
  // The shared stylesheet stays in the head once an outline has drawn, as it did in React,
  // so it is not counted.
  counts: () => ({
    nodes: document.getElementsByTagName("*").length - document.querySelectorAll("#docs-process-outline-style").length,
    listeners: listenerCounts(),
    timers: timerCount(),
    fibers: fiberCounts().live,
  }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

// The page of the DocEditor browser checks (DocEditor.browser.test.ts and the menus'
// checks): the Effect UI DocEditor, mounted and unmounted on demand, with tiptap's
// @tiptap/core Editor running inside its Mount, and the functions the tests call.
import { BrowserHost } from "@effect/ui/html"
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema"
import type { DocOp } from "@codecaine-ai/docs-model/doc-ops"
import type { Editor } from "@tiptap/core"
import { NodeSelection, TextSelection } from "@tiptap/pm/state"
import { Effect, Exit, Layer, Metric, Scope } from "effect"
import { DOC_REFERENCE_NAVIGATE_EVENT, type DocReferenceNavigateDetail } from "../../peek/peek-state"
import { detachedTargets, fiberCounts, fiberMetrics, listenerCounts, timerCount } from "../../effect-ui/testing/probes"
import { invariant } from "../../lib/invariant"
import { DocEditor, type DocEditorProps } from "../DocEditor"
import { NodeViewLayer } from "../doc-editor-session"

const metrics = Layer.succeed(Metric.FiberRuntimeMetrics, fiberMetrics)

const document_: DocDocument = {
  schemaVersion: 1,
  id: "browser-check",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p1", "p2", "d1", "p3", "p4"] },
    p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "First paragraph" }], children: [] },
    p2: {
      id: "p2",
      type: "paragraph",
      props: {},
      text: [
        { insert: "See " },
        { insert: "Intro", attributes: { reference: { kind: "doc", path: "guides/intro", label: "Intro" } } },
        { insert: " now" },
      ],
      children: [],
    },
    d1: { id: "d1", type: "divider", props: {}, children: [] },
    p3: { id: "p3", type: "paragraph", props: {}, text: [{ insert: "Link me please" }], children: [] },
    p4: { id: "p4", type: "paragraph", props: {}, text: [], children: [] },
  },
}

let scope: Scope.Closeable | undefined
let editor: Editor | null = null
const saves: Array<ReadonlyArray<DocOp>> = []
const navigations: Array<DocReferenceNavigateDetail> = []
document.addEventListener(DOC_REFERENCE_NAVIGATE_EVENT, (event) => {
  navigations.push((event as CustomEvent<DocReferenceNavigateDetail>).detail)
})

const props = (): DocEditorProps => ({
  document: document_,
  projectId: null,
  documentPath: null,
  autoSave: false,
  autoSaveDelayMs: null,
  changedBlockIds: null,
  context: {},
  client: null,
  host: {
    applyOps: async (ops) => {
      saves.push(ops)
      return { ok: true }
    },
    onEditorReady: (instance) => {
      editor = instance
    },
  },
  canReload: false,
})

const live = (): Editor => {
  invariant(editor !== null && !editor.isDestroyed, "the page has no mounted editor")
  return editor
}

// The position just inside the text of the first block whose text is `text`, at its end.
const endOf = (text: string): number => {
  let found = -1
  live().state.doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === "docBlockText" && node.textContent === text) found = pos + 1 + node.content.size
    return found < 0
  })
  invariant(found >= 0, `no block with text ${text}`)
  return found
}

const api = {
  mount: async () => {
    editor = null
    scope = Scope.makeUnsafe("sequential")
    await Effect.runPromise(
      BrowserHost.mountEffect(DocEditor, props(), document.getElementById("root")!, { head: false }).pipe(
        Scope.provide(scope),
        Effect.provide(Layer.merge(metrics, Layer.succeed(NodeViewLayer, metrics))),
      ),
    )
    while (editor === null) await new Promise((resolve) => setTimeout(resolve, 0))
  },
  unmount: async () => {
    const closing = scope
    scope = undefined
    if (closing) await Effect.runPromise(Scope.close(closing, Exit.void))
    // The node views close after the editor: let their Scopes finish.
    await new Promise((resolve) => setTimeout(resolve, 0))
  },
  cycles: async (count: number) => {
    for (let i = 0; i < count; i++) {
      await api.mount()
      await api.unmount()
    }
  },
  counts: () => ({
    nodes: document.getElementsByTagName("*").length,
    listeners: listenerCounts(),
    timers: timerCount(),
    fibers: fiberCounts().live,
  }),
  detached: () => detachedTargets(),
  selectNode: (type: string) => {
    const e = live()
    let found = -1
    e.state.doc.forEach((node, offset) => {
      if (found < 0 && node.type.name === type) found = offset
    })
    e.view.focus()
    e.view.dispatch(e.state.tr.setSelection(NodeSelection.create(e.state.doc, found)))
  },
  text: () => live().state.doc.textContent,
  blockTypes: () => {
    const types: Array<string> = []
    live().state.doc.forEach((node) => void types.push(node.type.name))
    return types
  },
  caretAtEndOf: (text: string) => {
    const e = live()
    e.view.focus()
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, endOf(text))))
  },
  caretInEmptyParagraph: () => {
    const e = live()
    let found = -1
    e.state.doc.forEach((node, offset) => {
      if (found < 0 && node.type.name === "docParagraph" && node.textContent === "") found = offset + 2
    })
    e.view.focus()
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, found)))
  },
  select: (text: string, word: string) => {
    const e = live()
    const end = endOf(text)
    const from = end - text.length + text.indexOf(word)
    e.view.focus()
    e.view.dispatch(e.state.tr.setSelection(TextSelection.create(e.state.doc, from, from + word.length)))
  },
  selection: () => {
    const selection = live().state.selection
    return {
      node: selection instanceof NodeSelection,
      nodeType: selection instanceof NodeSelection ? selection.node.type.name : null,
      from: selection.from,
      to: selection.to,
    }
  },
  links: () => {
    const hrefs: Array<string> = []
    live().state.doc.descendants((node) => {
      for (const mark of node.marks) if (mark.type.name === "link") hrefs.push(String(mark.attrs.href))
      return true
    })
    return hrefs
  },
  hasFocus: () => live().view.hasFocus(),
  activeElement: () => {
    const active = document.activeElement
    return active ? { tag: active.tagName, link: active.hasAttribute("data-doc-link-input") } : null
  },
  saves: () => saves.length,
  navigations: () => navigations.slice(),
  // Types `count` characters at the end of the first paragraph through the browser's own
  // input path (insertText fires beforeinput and input, and ProseMirror reads the DOM), and
  // times them until the paragraph's DOM shows every one.
  timeTyping: async (count: number) => {
    const e = live()
    api.caretAtEndOf("First paragraph")
    const paragraph = e.view.dom.querySelector("[data-block-id='p1']")!
    const before = paragraph.textContent ?? ""
    const start = performance.now()
    for (let i = 0; i < count; i++) {
      document.execCommand("insertText", false, "x")
      await Promise.resolve()
    }
    while ((paragraph.textContent ?? "").length < before.length + count) await Promise.resolve()
    return performance.now() - start
  },
}
;(globalThis as unknown as { __t: typeof api }).__t = api

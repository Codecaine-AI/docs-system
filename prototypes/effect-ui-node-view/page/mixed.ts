import Document from "@tiptap/extension-document"
import Paragraph from "@tiptap/extension-paragraph"
import Text from "@tiptap/extension-text"
import { UndoRedo } from "@tiptap/extensions"
import { type Editor } from "@tiptap/core"
import { EditorContent, useEditor } from "@tiptap/react"
import { createElement as e, useEffect } from "react"
import { createRoot } from "react-dom/client"
import { EffectUiRuntime } from "../src/EffectUiNodeView.ts"
import { hostLayer } from "./host.ts"
import { EffectCounter, mounts } from "./nodes.ts"
import { fiberCounts, listenerCounts } from "./probes.ts"
import { ReactCounter } from "./ReactCounter.ts"

let current: Editor | undefined
let destroyed: Promise<void> | undefined
let runtimeStorage: { disposed: Promise<void> | undefined } | undefined

// The docs-viewer's host shape: a React app that owns the editor through useEditor.
const App = () => {
  const editor = useEditor({
    extensions: [Document, Paragraph, Text, UndoRedo, EffectUiRuntime.configure({ layer: hostLayer }), EffectCounter, ReactCounter],
    content: "<p>before</p><p>after</p>",
    immediatelyRender: true
  })
  useEffect(() => {
    current = editor ?? undefined
    // tiptap drops `editor.storage` on destroy, so keep the runtime's storage from before.
    const storage = editor ? (editor.storage as any).effectUiRuntime : undefined
    runtimeStorage = storage
    if (editor) editor.on("destroy", () => (destroyed = Promise.resolve().then(() => storage.disposed)))
  }, [editor])
  return e(EditorContent, { editor })
}

const container = document.getElementById("root")!
const preApp = { domNodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }
const root = createRoot(container)
root.render(e(App))

const editor = () => current!
const insert = (name: string, label: string) => {
  const ed = editor()
  const pos = ed.state.doc.child(0).nodeSize
  ed.view.dispatch(ed.state.tr.insert(pos, ed.schema.nodes[name]!.create({ label })))
}
const remove = (name: string) => {
  const ed = editor()
  let found: number | undefined
  ed.state.doc.descendants((node, pos) => {
    if (found === undefined && node.type.name === name) found = pos
    return found === undefined
  })
  if (found !== undefined) ed.view.dispatch(ed.state.tr.delete(found, found + ed.state.doc.nodeAt(found)!.nodeSize))
}

;(globalThis as any).__t = {
  ready: () => current !== undefined,
  preApp: () => preApp,
  editor,
  insert,
  remove,
  setLabel: (name: string, label: string) => {
    const ed = editor()
    let found: number | undefined
    ed.state.doc.descendants((node, pos) => {
      if (found === undefined && node.type.name === name) found = pos
      return found === undefined
    })
    ed.view.dispatch(ed.state.tr.setNodeAttribute(found!, "label", label))
  },
  doc: () => editor().state.doc.toJSON(),
  allClosed: () => Promise.all(mounts.map((m) => m.closed)).then(() => mounts.length),
  unmountApp: async () => {
    root.unmount()
    // useEditor destroys the editor after the component unmounts.
    for (let i = 0; i < 50 && destroyed === undefined; i++) await new Promise((r) => setTimeout(r, 10))
    await destroyed
    return { destroyed: destroyed !== undefined, disposed: runtimeStorage?.disposed !== undefined }
  },
  counts: () => ({
    domNodes: document.getElementsByTagName("*").length,
    nodeViews: document.querySelectorAll("[data-type='effectCounter'], [data-type='reactCounter']").length,
    listeners: listenerCounts({ exclude: container }),
    fibers: fiberCounts(),
    openScopes: mounts.filter((m) => m.scope.state._tag !== "Closed").length,
    mounts: mounts.length
  })
}

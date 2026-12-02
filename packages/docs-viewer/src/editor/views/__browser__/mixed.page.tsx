// The page of the mixed check: one editor, hosted by React through useEditor, with a
// ReactNodeViewRenderer node and an EffectUiNodeView node.
import { type Editor } from "@tiptap/core"
import { EditorContent, useEditor } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { useEffect } from "react"
import { createRoot } from "react-dom/client"
import { connectedListeners, detachedTargets, fiberCounts, listenerCounts } from "../../../effect-ui/testing/probes"
import { EffectUiRuntime, runtimeStorage, type RuntimeStorage } from "../effect-ui-node-view"
import { baseKit, hostLayer } from "./host"
import { EffectCounter, mounts } from "./nodes"
import { ReactCounter } from "./ReactCounter"

let current: Editor | undefined
let destroyed: Promise<void> | undefined
let storage: RuntimeStorage | undefined

// The docs-viewer's host shape: a React app that owns the editor through useEditor.
const App = () => {
  const editor = useEditor({
    extensions: [StarterKit.configure(baseKit()), EffectUiRuntime.configure({ layer: hostLayer }), EffectCounter, ReactCounter],
    content: "<p>before</p><p>after</p>",
    immediatelyRender: true,
  })
  useEffect(() => {
    current = editor ?? undefined
    // tiptap drops `editor.storage` on destroy, so keep the runtime's storage from before.
    const kept = editor ? runtimeStorage(editor) : undefined
    storage = kept
    if (editor) editor.on("destroy", () => (destroyed = Promise.resolve().then(() => kept?.disposed)))
  }, [editor])
  return <EditorContent editor={editor} />
}

const container = document.getElementById("root")!
const preApp = { domNodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }
const root = createRoot(container)
root.render(<App />)

const editor = () => current!
const find = (name: string) => {
  let found: number | undefined
  editor().state.doc.descendants((node, pos) => {
    if (found === undefined && node.type.name === name) found = pos
    return found === undefined
  })
  return found
}

const api = {
  ready: () => current !== undefined,
  preApp: () => preApp,
  insert: (name: string, label: string) => {
    const ed = editor()
    const pos = ed.state.doc.child(0).nodeSize
    ed.view.dispatch(ed.state.tr.insert(pos, ed.schema.nodes[name]!.create({ label })))
  },
  remove: (name: string) => {
    const ed = editor()
    const found = find(name)
    if (found !== undefined) ed.view.dispatch(ed.state.tr.delete(found, found + ed.state.doc.nodeAt(found)!.nodeSize))
  },
  setLabel: (name: string, label: string) => {
    const ed = editor()
    ed.view.dispatch(ed.state.tr.setNodeAttribute(find(name)!, "label", label))
  },
  doc: () => editor().state.doc.toJSON(),
  allClosed: () => Promise.all(mounts.map((m) => m.closed)).then(() => mounts.length),
  unmountApp: async () => {
    root.unmount()
    // useEditor destroys the editor after the component unmounts.
    for (let i = 0; i < 50 && destroyed === undefined; i++) await new Promise((r) => setTimeout(r, 10))
    await destroyed
    return { destroyed: destroyed !== undefined, disposed: storage?.disposed !== undefined }
  },
  counts: () => ({
    domNodes: document.getElementsByTagName("*").length,
    nodeViews: document.querySelectorAll("[data-type='effectCounter'], [data-type='reactCounter']").length,
    listeners: listenerCounts({ exclude: container }),
    fibers: fiberCounts(),
    openScopes: mounts.filter((m) => m.scope.state._tag !== "Closed").length,
    mounts: mounts.length,
  }),
  connectedListeners: () => connectedListeners(),
  connectedListenersOutsideRoot: () => connectedListeners({ exclude: container }),
  detachedTargets: () => detachedTargets(),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

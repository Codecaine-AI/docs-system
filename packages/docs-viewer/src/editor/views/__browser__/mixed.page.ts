import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { connectedListeners, detachedTargets, fiberCounts, listenerCounts } from "../../../effect-ui/testing/probes"
import { EffectUiRuntime, runtimeStorage } from "../effect-ui-node-view"
import { baseKit, hostLayer } from "./host"
import { defaultCounter, EffectCounter, mounts } from "./nodes"

const container = document.getElementById("root")
const preAppDomNodes = document.getElementsByTagName("*").length
const companion = defaultCounter("companionCounter")
const editor = new Editor({
  element: container,
  extensions: [StarterKit.configure(baseKit()), EffectUiRuntime.configure({ layer: hostLayer }), EffectCounter, companion],
  content: "<p>before</p><p>after</p>",
})
// Tiptap drops the extension storage on destroy. Keep the reference for the lifecycle check.
const storage = runtimeStorage(editor)

const find = (name: string) => {
  let found: number | undefined
  editor.state.doc.descendants((node, pos) => {
    if (found === undefined && node.type.name === name) found = pos
    return found === undefined
  })
  return found
}

const api = {
  preAppDomNodes: () => preAppDomNodes,
  insert: (name: string, label: string) => {
    const pos = editor.state.doc.child(0).nodeSize
    editor.view.dispatch(editor.state.tr.insert(pos, editor.schema.nodes[name]!.create({ label })))
  },
  remove: (name: string) => {
    const pos = find(name)
    const node = pos === undefined ? null : editor.state.doc.nodeAt(pos)
    if (pos !== undefined && node !== null) editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize))
  },
  setLabel: (name: string, label: string) =>
    editor.view.dispatch(editor.state.tr.setNodeAttribute(find(name)!, "label", label)),
  doc: () => editor.state.doc.toJSON(),
  allClosed: () => Promise.all(mounts.map((mount) => mount.closed)),
  destroyEditor: async () => {
    editor.destroy()
    await storage?.disposed
    return { destroyed: editor.isDestroyed, disposed: storage?.disposed !== undefined }
  },
  counts: () => ({
    domNodes: document.getElementsByTagName("*").length,
    nodeViews: document.querySelectorAll("[data-type='effectCounter'], .node-companionCounter").length,
    listeners: listenerCounts(),
    fibers: fiberCounts(),
    openScopes: mounts.filter((mount) => mount.scope.state._tag !== "Closed").length,
    mounts: mounts.length,
  }),
  connectedListeners: () => connectedListeners(),
  detachedTargets: () => detachedTargets(),
}
Object.assign(globalThis, { __t: api })

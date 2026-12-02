import { Editor } from "@tiptap/core"
import Document from "@tiptap/extension-document"
import Paragraph from "@tiptap/extension-paragraph"
import Text from "@tiptap/extension-text"
import { UndoRedo } from "@tiptap/extensions"
import { closeHistory } from "@tiptap/pm/history"
import { NodeSelection, TextSelection } from "@tiptap/pm/state"
import { EffectUiRuntime } from "../src/EffectUiNodeView.ts"
import { hostLayer, logs } from "./host.ts"
import { EffectCallout, EffectCounter, mounts, PlainCounter } from "./nodes.ts"
import { fiberCounts, listenerCounts } from "./probes.ts"

const editor = new Editor({
  element: document.getElementById("editor")!,
  extensions: [
    Document,
    Paragraph,
    Text,
    UndoRedo,
    EffectUiRuntime.configure({ layer: hostLayer }),
    EffectCounter,
    EffectCallout,
    PlainCounter
  ],
  content: "<p>before</p><p>after</p>"
})

const storage = () => (editor.storage as any).effectUiRuntime

const findNode = (name = "effectCounter") => {
  let found: number | undefined
  editor.state.doc.descendants((node, pos) => {
    if (found === undefined && node.type.name === name) found = pos
    return found === undefined
  })
  return found
}

const api = {
  editor,
  mounts,
  logs,
  findNode,
  // Inserts a node between the two first paragraphs.
  insert: (label: unknown = "hello", name = "effectCounter") => {
    const pos = editor.state.doc.child(0).nodeSize
    editor.view.dispatch(editor.state.tr.insert(pos, editor.schema.nodes[name]!.create({ label })))
  },
  insertMany: (count: number, name: string) => {
    const pos = editor.state.doc.child(0).nodeSize
    const nodes = Array.from({ length: count }, (_, i) => editor.schema.nodes[name]!.create({ label: `n${i}` }))
    editor.view.dispatch(editor.state.tr.insert(pos, nodes))
  },
  insertCallout: (tone: unknown = "info", text = "body") => {
    const pos = editor.state.doc.child(0).nodeSize
    const schema = editor.schema
    editor.view.dispatch(
      closeHistory(
        editor.state.tr.insert(pos, schema.nodes["effectCallout"]!.create({ tone }, schema.nodes["paragraph"]!.create(null, schema.text(text))))
      )
    )
    // The insert is its own undo step: typing after it starts a new one.
    editor.view.dispatch(closeHistory(editor.state.tr))
  },
  removeAll: (name = "effectCounter") => {
    let tr = editor.state.tr
    const ranges: Array<[number, number]> = []
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === name) ranges.push([pos, pos + node.nodeSize])
      return true
    })
    for (const [from, to] of ranges.reverse()) tr = tr.delete(from, to)
    editor.view.dispatch(tr)
  },
  remove: (name = "effectCounter") => {
    const pos = findNode(name)
    if (pos === undefined) return
    const node = editor.state.doc.nodeAt(pos)!
    editor.view.dispatch(editor.state.tr.delete(pos, pos + node.nodeSize))
  },
  setAttr: (key: string, value: unknown, name = "effectCounter") =>
    editor.view.dispatch(editor.state.tr.setNodeAttribute(findNode(name)!, key, value)),
  setLabel: (label: unknown) => api.setAttr("label", label),
  selectNode: (name = "effectCounter") =>
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, findNode(name)!))),
  caretAt: (pos: number) => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos))),
  selection: () => {
    const sel = editor.state.selection
    return { type: sel instanceof NodeSelection ? "node" : sel.constructor.name, from: sel.from, to: sel.to, json: sel.toJSON() }
  },
  text: () => editor.state.doc.textContent,
  doc: () => editor.state.doc.toJSON(),
  allClosed: () => Promise.all(mounts.map((m) => m.closed)).then(() => mounts.length),
  builds: () => storage().builds,
  counts: () => ({
    domNodes: document.getElementsByTagName("*").length,
    editorNodes: editor.view.dom.getElementsByTagName("*").length,
    nodeViews: document.querySelectorAll("[data-type='effectCounter'], [data-type='effectCallout']").length,
    listeners: listenerCounts(),
    fibers: fiberCounts(),
    openScopes: mounts.filter((m) => m.scope.state._tag !== "Closed").length,
    mounts: mounts.length,
    liveViews: storage().views.size
  })
}
;(globalThis as any).__t = api

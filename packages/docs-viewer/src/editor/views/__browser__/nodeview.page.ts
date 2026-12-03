// The page of effect-ui-node-view.browser.test.ts: one plain tiptap editor with Effect UI
// node views, and the functions the test calls.
import { Editor } from "@tiptap/core"
import { closeHistory } from "@tiptap/pm/history"
import { NodeSelection, TextSelection } from "@tiptap/pm/state"
import StarterKit from "@tiptap/starter-kit"
import { connectedListeners, fiberCounts, listenerCounts } from "../../../effect-ui/testing/probes"
import { EffectUiRuntime, runtimeStorage, setNodeViewContext } from "../effect-ui-node-view"
import { baseKit, hostLayer, logs } from "./host"
import { DefaultCounter, EffectCallout, EffectCounter, mounts, PlainCounter } from "./nodes"

const editor = new Editor({
  element: document.getElementById("root"),
  extensions: [
    StarterKit.configure(baseKit()),
    EffectUiRuntime.configure({ layer: hostLayer }),
    EffectCounter,
    DefaultCounter,
    EffectCallout,
    PlainCounter,
  ],
  content: "<p>before</p><p>after</p>",
})

const storage = () => runtimeStorage(editor)!
const nodeType = (name: string) => editor.schema.nodes[name]!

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
    editor.view.dispatch(editor.state.tr.insert(pos, nodeType(name).create({ label })))
  },
  insertMany: (count: number, name: string) => {
    const pos = editor.state.doc.child(0).nodeSize
    const nodes = Array.from({ length: count }, (_, i) => nodeType(name).create({ label: `n${i}` }))
    editor.view.dispatch(editor.state.tr.insert(pos, nodes))
  },
  updateCounterLabels: () => {
    const transaction = editor.state.tr
    let index = 0
    editor.state.doc.forEach((node, pos) => {
      if (node.type.name === "effectCounter") {
        transaction.setNodeAttribute(pos, "label", `updated ${index++}`)
      }
    })
    editor.view.dispatch(transaction)
  },
  insertCallout: (tone: unknown = "info", text = "body") => {
    const pos = editor.state.doc.child(0).nodeSize
    const schema = editor.schema
    editor.view.dispatch(
      closeHistory(
        editor.state.tr.insert(pos, nodeType("effectCallout").create({ tone }, nodeType("paragraph").create(null, schema.text(text)))),
      ),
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
  setLabel: (label: unknown, name = "effectCounter") => api.setAttr("label", label, name),
  selectNode: (name = "effectCounter") =>
    editor.view.dispatch(editor.state.tr.setSelection(NodeSelection.create(editor.state.doc, findNode(name)!))),
  caretAt: (pos: number) => editor.view.dispatch(editor.state.tr.setSelection(TextSelection.create(editor.state.doc, pos))),
  selection: () => {
    const sel = editor.state.selection
    return { type: sel instanceof NodeSelection ? "node" : sel.constructor.name, from: sel.from, to: sel.to, json: sel.toJSON() }
  },
  selectedText: () => {
    const { from, to } = editor.state.selection
    return editor.state.doc.textBetween(from, to)
  },
  hasFocus: () => editor.view.hasFocus(),
  firstText: () => editor.state.doc.child(0).textContent,
  text: () => editor.state.doc.textContent,
  doc: () => editor.state.doc.toJSON(),
  // Ends the open undo step, so the next change starts a new one.
  closeHistory: () => editor.view.dispatch(closeHistory(editor.state.tr)),
  undo: () => editor.commands.undo(),
  redo: () => editor.commands.redo(),
  setEditable: (editable: boolean) => editor.setEditable(editable),
  setContext: (prefix: string) => setNodeViewContext(editor, { resolveAssetSrc: (src) => `${prefix}/${src}` }),
  mark: () => {
    ;(document.querySelector("[data-testid='increment']") as unknown as { __marker: string }).__marker = "same-node"
    ;(document.querySelector("[data-type='effectCounter']") as unknown as { __marker: string }).__marker = "same-dom"
  },
  marks: () => ({
    button: (document.querySelector("[data-testid='increment']") as unknown as { __marker?: string }).__marker,
    dom: (document.querySelector("[data-type='effectCounter']") as unknown as { __marker?: string }).__marker,
    count: document.querySelector("[data-testid='increment']")!.textContent,
  }),
  decodeErrors: () =>
    logs
      .filter((log) => log.level === "Error")
      .flatMap((log) => (Array.isArray(log.message) ? log.message : [log.message]))
      .filter((message) => message?._tag === "NodeAttrsDecodeError")
      .map((message) => ({ _tag: message._tag, node: message.node, attrs: message.attrs })),
  // Inserts 100 nodes in one transaction and times it until all 100 labels show.
  timeStart: async (name: string) => {
    const shown = () => document.querySelectorAll(`[data-type='${name}'] [data-testid='label']`).length === 100
    const start = performance.now()
    api.insertMany(100, name)
    while (!shown()) await new Promise((resolve) => setTimeout(resolve, 0))
    const ms = performance.now() - start
    api.removeAll(name)
    return ms
  },
  allClosed: () => Promise.all(mounts.map((m) => m.closed)).then(() => mounts.length),
  builds: () => storage().builds,
  counts: () => ({
    domNodes: document.getElementsByTagName("*").length,
    editorNodes: editor.view.dom.getElementsByTagName("*").length,
    nodeViews: document.querySelectorAll("[data-type='effectCounter'], [data-type='effectCallout'], .node-defaultCounter").length,
    listeners: listenerCounts(),
    fibers: fiberCounts(),
    openScopes: mounts.filter((m) => m.scope.state._tag !== "Closed").length,
    mounts: mounts.length,
    liveViews: storage().views.size,
  }),
  connectedListeners: () => connectedListeners(),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

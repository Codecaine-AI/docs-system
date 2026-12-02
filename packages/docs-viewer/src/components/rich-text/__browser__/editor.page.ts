// The page of the rich-text node views' browser checks: one tiptap editor, set
// up as DocEditor sets it up, with the callout (editable body), app embed, HTML
// and image grid node views, and the functions the tests call.
import { Editor, type Node } from "@tiptap/core"
import { closeHistory } from "@tiptap/pm/history"
import StarterKit from "@tiptap/starter-kit"
import { DocAppEmbed, DocHtml, DocImageGrid, TEXT_BLOCK_NODES } from "../../../editor/core/schema"
import { DocAtomAttrs } from "../../../editor/views/atom-node-view"
import * as EffectUiNodeView from "../../../editor/views/effect-ui-node-view"
import { hostLayer } from "../../../editor/views/__browser__/host"
import { fiberCounts, listenerCounts } from "../../../effect-ui/testing/probes"
import { AppEmbedEditorNodeView } from "../app-embed-editor-node-view"
import type { AppEmbedHost } from "../app-embed-host"
import { HtmlEditorNodeView } from "../html-editor-node-view"
import { ImageGridEditorNodeView } from "../image-grid-editor-node-view"
import { TABLE_NODES, tableBlock } from "./table"

const mounts: Array<EffectUiNodeView.Mounted> = []

// Each atom with its node view, as node-views.ts wires it.
const withView = (node: Node, component: Parameters<typeof EffectUiNodeView.make>[0]["component"]) =>
  node.extend({
    addNodeView() {
      return EffectUiNodeView.make({
        name: node.name,
        attrs: DocAtomAttrs,
        component,
        onMount: (mounted) => void mounts.push(mounted),
      })
    },
  })

/** An app host that runs every app from a page of its own: `data:` HTML that names the app. */
const appHost: AppEmbedHost = {
  resolve: (ref) =>
    ref.app === "missing"
      ? null
      : { src: `data:text/html,<p id="app">App ${ref.app}${ref.view ? ` / ${ref.view}` : ""} ready</p>` },
}

const svg = (fill: string) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200"><rect width="320" height="200" fill="${fill}"/></svg>`)}`

const block = (type: string, blockId: string, blockProps: Record<string, unknown>) => ({
  type,
  attrs: { blockId, blockProps, blockText: null },
})

const content = {
  type: "doc",
  content: [
    { type: "docParagraph", attrs: { blockId: "p1", blockProps: {} }, content: [{ type: "docBlockText", content: [{ type: "text", text: "before" }] }] },
    { type: "docCallout", attrs: { blockId: "callout", blockProps: { tone: "warning", title: "Check this", kind: "Requirement" } }, content: [{ type: "docBlockText" }] },
    block("docAppEmbed", "app", { app: "graph", view: "map", title: "Map" }),
    block("docHtml", "html", { title: "Diagram", html: '<div style="width:600px;height:900px;background:#eee">Tall artifact</div>' }),
    block("docImageGrid", "grid", { images: [{ src: svg("#c33"), heading: "Before" }, { src: svg("#3c3"), heading: "After" }], columns: 2 }),
    ...(TABLE_NODES.length > 0 ? [tableBlock] : []),
    { type: "docParagraph", attrs: { blockId: "p2", blockProps: {} }, content: [{ type: "docBlockText", content: [{ type: "text", text: "after" }] }] },
  ],
}

const editor = new Editor({
  element: document.getElementById("root"),
  extensions: [
    StarterKit.configure({
      blockquote: false,
      bulletList: false,
      code: false,
      codeBlock: false,
      heading: false,
      horizontalRule: false,
      italic: false,
      strike: false,
      listItem: false,
      listKeymap: false,
      orderedList: false,
      paragraph: false,
      trailingNode: false,
      link: false,
    }),
    EffectUiNodeView.EffectUiRuntime.configure({ layer: hostLayer, context: { appEmbeds: appHost } }),
    ...TEXT_BLOCK_NODES,
    withView(DocAppEmbed, AppEmbedEditorNodeView),
    withView(DocHtml, HtmlEditorNodeView),
    withView(DocImageGrid, ImageGridEditorNodeView),
    ...TABLE_NODES,
  ],
  content,
})
// The loaded doc is not an undo step.
editor.view.dispatch(closeHistory(editor.state.tr))

const findNode = (name: string) => {
  let found: number | undefined
  editor.state.doc.descendants((node, pos) => {
    if (found === undefined && node.type.name === name) found = pos
    return found === undefined
  })
  return found
}

const api = {
  hasTable: () => TABLE_NODES.length > 0,
  doc: () => editor.state.doc.toJSON(),
  textOf: (name: string) => {
    const pos = findNode(name)
    return pos === undefined ? null : editor.state.doc.nodeAt(pos)!.textContent
  },
  attrsOf: (name: string) => {
    const pos = findNode(name)
    return pos === undefined ? null : editor.state.doc.nodeAt(pos)!.attrs
  },
  hasFocus: () => editor.view.hasFocus(),
  undo: () => editor.commands.undo(),
  closeHistory: () => editor.view.dispatch(closeHistory(editor.state.tr)),
  setEditable: (editable: boolean) => editor.setEditable(editable),
  /** Takes the app host away from every node view. */
  dropAppHost: () => EffectUiNodeView.setNodeViewContext(editor, {}),
  setBlockProps: (name: string, blockProps: Record<string, unknown>) =>
    editor.view.dispatch(editor.state.tr.setNodeAttribute(findNode(name)!, "blockProps", blockProps)),
  /** Deletes every node view's node, leaving the two paragraphs. */
  removeBlocks: () => {
    const keep = new Set(["docParagraph"])
    const ranges: Array<[number, number]> = []
    editor.state.doc.forEach((node, offset) => {
      if (!keep.has(node.type.name)) ranges.push([offset, offset + node.nodeSize])
    })
    let tr = editor.state.tr
    for (const [from, to] of ranges.reverse()) tr = tr.delete(from, to)
    editor.view.dispatch(tr)
  },
  /** Loads the page's doc again, with every node view. */
  restoreBlocks: () => editor.commands.setContent(content),
  allClosed: () => Promise.all(mounts.map((m) => m.closed)).then(() => mounts.length),
  counts: () => ({
    nodeViews: editor.view.dom.querySelectorAll("[data-node-view-wrapper]").length,
    liveViews: EffectUiNodeView.runtimeStorage(editor)!.views.size,
    listeners: listenerCounts(),
    fibers: fiberCounts(),
    bodyOverflow: document.body.style.overflow,
  }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

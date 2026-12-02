// The page of the structured-table browser checks: one tiptap editor whose table
// node draws with StructuredTableNodeView, wired the way node-views.ts wires it,
// and a read block mounted on its own.
import { BrowserHost } from "@effect/ui/html"
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { Effect, Exit, Scope } from "effect"
import { fiberCounts, listenerCounts, timerCount } from "../../../effect-ui/testing/probes"
import { DocAtomAttrs } from "../../../editor/views/atom-node-view"
import * as EffectUiNodeView from "../../../editor/views/effect-ui-node-view"
import { baseKit, hostLayer } from "../../../editor/views/__browser__/host"
import { StructuredTableNodeView } from "../editor-node-view"
import { DocStructuredTable } from "../editor-nodes"
import { StructuredTableBlock } from "../StructuredTableDocsBlock"

const DocStructuredTableWithView = DocStructuredTable.extend({
  addNodeView() {
    return EffectUiNodeView.make({ name: DocStructuredTable.name, attrs: DocAtomAttrs, component: StructuredTableNodeView })
  },
})

let editor: Editor | undefined
let blockScope: Scope.Closeable | undefined

const tableProps = (): Record<string, unknown> => {
  let props: Record<string, unknown> = {}
  editor?.state.doc.descendants((node) => {
    if (node.type.name === "docStructuredTable") props = node.attrs.blockProps as Record<string, unknown>
    return true
  })
  return props
}

const api = {
  mount: (columns: unknown[], rows: unknown[][]) => {
    editor = new Editor({
      element: document.getElementById("root"),
      extensions: [
        StarterKit.configure(baseKit()),
        EffectUiNodeView.EffectUiRuntime.configure({ layer: hostLayer, context: {} }),
        DocStructuredTableWithView,
      ],
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "before" }] },
          { type: "docStructuredTable", attrs: { blockId: "tbl-1", blockProps: { columns, rows } } },
          { type: "paragraph", content: [{ type: "text", text: "after" }] },
        ],
      },
    })
  },
  destroy: async () => {
    const storage = editor && EffectUiNodeView.runtimeStorage(editor)
    editor?.destroy()
    editor = undefined
    await storage?.disposed
  },
  mountBlock: async (columns: unknown[], rows: unknown[][], width: number) => {
    const root = document.getElementById("block")!
    root.style.width = `${width}px`
    blockScope = Scope.makeUnsafe("sequential")
    await Effect.runPromise(
      BrowserHost.mountEffect(StructuredTableBlock, { id: "tbl-r", columns, rows } as never, root, { head: false }).pipe(
        Scope.provide(blockScope),
      ),
    )
  },
  unmountBlock: async () => {
    if (blockScope) await Effect.runPromise(Scope.close(blockScope, Exit.void))
    blockScope = undefined
  },
  undo: () => editor?.commands.undo(),
  columns: () => tableProps().columns,
  rows: () => tableProps().rows,
  activeLabel: () => document.activeElement?.getAttribute("aria-label") ?? null,
  editorHasFocus: () => editor?.view.hasFocus() ?? false,
  counts: () => ({
    nodes: document.getElementsByTagName("*").length,
    listeners: listenerCounts(),
    timers: timerCount(),
    fibers: fiberCounts().live,
    cursor: document.body.style.cursor,
  }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

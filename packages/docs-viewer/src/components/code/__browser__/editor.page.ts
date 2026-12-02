// The page of editor-node-view.browser.test.ts: a plain tiptap editor with the code block's
// Effect UI node view, wired as node-views.ts wires DocCodeBlockWithView.
import { Editor } from "@tiptap/core"
import StarterKit from "@tiptap/starter-kit"
import { DocCodeBlockAttrs } from "../../../editor/views/atom-node-view"
import { EffectUiRuntime, make, runtimeStorage } from "../../../editor/views/effect-ui-node-view"
import { baseKit, hostLayer } from "../../../editor/views/__browser__/host"
import { fiberCounts, listenerCounts } from "../../../effect-ui/testing/probes"
import { CodeBlockNodeView } from "../editor-node-view"
import { DocCodeBlock } from "../editor-nodes"

const CodeWithView = DocCodeBlock.extend({
  addNodeView() {
    return make({ name: DocCodeBlock.name, attrs: DocCodeBlockAttrs, component: CodeBlockNodeView, content: true })
  },
})

let editor: Editor | undefined

const codeBlock = () => editor!.state.doc.child(1)

const api = {
  create: () => {
    editor = new Editor({
      element: document.getElementById("root"),
      extensions: [StarterKit.configure(baseKit()), EffectUiRuntime.configure({ layer: hostLayer, context: {} }), CodeWithView],
      content: {
        type: "doc",
        content: [
          { type: "paragraph", content: [{ type: "text", text: "before" }] },
          {
            type: "docCodeBlock",
            attrs: { blockId: "code-1", blockProps: { annotations: [{ lines: "2", note: "Second line." }] }, language: "ts" },
            content: [{ type: "text", text: "const a = 1;\nconst b = 2;" }],
          },
        ],
      },
    })
  },
  /** Puts the caret at the end of the code block's text. */
  caretAtCodeEnd: () => {
    const end = editor!.state.doc.child(0).nodeSize + codeBlock().nodeSize - 1
    editor!.chain().focus().setTextSelection(end).run()
  },
  code: () => ({ text: codeBlock().textContent, language: codeBlock().attrs.language as string | null }),
  undo: () => editor!.commands.undo(),
  destroy: async () => {
    const storage = runtimeStorage(editor!)!
    editor!.destroy()
    editor = undefined
    await storage.disposed
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts(), fibers: fiberCounts().live }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

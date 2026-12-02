import { Node } from "@tiptap/core"
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react"
import { useState } from "react"

// The shape of a docs-viewer node view on main: a React component through ReactNodeViewRenderer.
const ReactCounterView = ({ node, updateAttributes }: ReactNodeViewProps) => {
  const [count, setCount] = useState(0)
  return (
    <NodeViewWrapper data-type="reactCounter" contentEditable={false}>
      <span data-testid="label">{String(node.attrs["label"])}</span>{" "}
      <button type="button" data-testid="increment" onClick={() => setCount((c) => c + 1)}>{`Count: ${count}`}</button>{" "}
      <button type="button" data-testid="rename" onClick={() => updateAttributes({ label: `${node.attrs["label"]}!` })}>
        Rename
      </button>
    </NodeViewWrapper>
  )
}

export const ReactCounter = Node.create({
  name: "reactCounter",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => ({ label: { default: "hello" } }),
  parseHTML: () => [{ tag: "div[data-type='reactCounter']" }],
  renderHTML: ({ HTMLAttributes }) => ["div", { ...HTMLAttributes, "data-type": "reactCounter" }],
  addNodeView: () => ReactNodeViewRenderer(ReactCounterView),
})

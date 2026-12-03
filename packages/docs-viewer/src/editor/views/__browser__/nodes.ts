import { Node } from "@tiptap/core"
import type { NodeView } from "@tiptap/pm/view"
import * as EffectUiNodeView from "../effect-ui-node-view"
import { Callout, CalloutAttrs } from "./Callout"
import { CounterCard, CounterCardAttrs } from "./CounterCard"

export const mounts: Array<EffectUiNodeView.Mounted> = []
const onMount = (mounted: EffectUiNodeView.Mounted) => void mounts.push(mounted)

const counter = (name: string) => ({
  name,
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes: () => ({ label: { default: "hello" } }),
  parseHTML: () => [{ tag: `div[data-type='${name}']` }],
  renderHTML: ({ HTMLAttributes }: { HTMLAttributes: Record<string, unknown> }) =>
    ["div", { ...HTMLAttributes, "data-type": name }] as const,
})

// The card that keeps focus and the selection in the editor when one of its buttons is
// pressed, with each write as its own undo step.
export const EffectCounter = Node.create({
  ...counter("effectCounter"),
  addNodeView: () =>
    EffectUiNodeView.make({
      name: "effectCounter",
      attrs: CounterCardAttrs,
      component: CounterCard,
      dom: { "data-type": "effectCounter" },
      events: "keep-editor-focus",
      ownUndoStep: true,
      onMount,
    }),
})

// With the defaults, a button can take focus from the editor.
export const defaultCounter = (name: string) =>
  Node.create({
    ...counter(name),
    addNodeView: () =>
      EffectUiNodeView.make({ name, attrs: CounterCardAttrs, component: CounterCard, onMount }),
  })

export const DefaultCounter = defaultCounter("defaultCounter")

export const EffectCallout = Node.create({
  name: "effectCallout",
  group: "block",
  content: "paragraph+",
  defining: true,
  addAttributes: () => ({ tone: { default: "info" } }),
  parseHTML: () => [{ tag: "div[data-type='effectCallout']" }],
  renderHTML: ({ HTMLAttributes }) => ["div", { ...HTMLAttributes, "data-type": "effectCallout" }, 0],
  addNodeView: () =>
    EffectUiNodeView.make({
      name: "effectCallout",
      attrs: CalloutAttrs,
      component: Callout,
      content: true,
      dom: { "data-type": "effectCallout" },
      events: "keep-editor-focus",
      ownUndoStep: true,
      onMount,
    }),
})

// The same card in plain DOM, to time against.
export const PlainCounter = Node.create({
  ...counter("plainCounter"),
  addNodeView: () => ({ node }): NodeView => {
    const dom = document.createElement("div")
    dom.dataset["type"] = "plainCounter"
    dom.contentEditable = "false"
    const label = document.createElement("span")
    label.dataset["testid"] = "label"
    label.textContent = node.attrs["label"]
    const button = document.createElement("button")
    button.type = "button"
    let count = 0
    button.textContent = "Count: 0"
    const onClick = () => void (button.textContent = `Count: ${++count}`)
    button.addEventListener("click", onClick)
    dom.append(label, " ", button)
    return {
      dom,
      update: (next) => {
        if (next.type !== node.type) return false
        label.textContent = next.attrs["label"]
        return true
      },
      stopEvent: (event) => event.target instanceof Element && event.target.closest("button") !== null,
      ignoreMutation: () => true,
      destroy: () => button.removeEventListener("click", onClick),
    }
  },
})

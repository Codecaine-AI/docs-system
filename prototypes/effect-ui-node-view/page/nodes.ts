import { Node } from "@tiptap/core"
import type { NodeView } from "@tiptap/pm/view"
import * as EffectUiNodeView from "../src/EffectUiNodeView.ts"
import { Callout, CalloutAttrs } from "./Callout.ts"
import { CounterCard, CounterCardAttrs } from "./CounterCard.ts"

export const mounts: Array<EffectUiNodeView.Mounted> = []
const onMount = (mounted: EffectUiNodeView.Mounted) => void mounts.push(mounted)

export const EffectCounter = Node.create({
  name: "effectCounter",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes: () => ({ label: { default: "hello" } }),
  parseHTML: () => [{ tag: "div[data-type='effectCounter']" }],
  renderHTML: ({ HTMLAttributes }) => ["div", { ...HTMLAttributes, "data-type": "effectCounter" }],
  addNodeView: () =>
    EffectUiNodeView.make({ name: "effectCounter", attrs: CounterCardAttrs, component: CounterCard, onMount })
})

export const EffectCallout = Node.create({
  name: "effectCallout",
  group: "block",
  content: "paragraph+",
  defining: true,
  addAttributes: () => ({ tone: { default: "info" } }),
  parseHTML: () => [{ tag: "div[data-type='effectCallout']" }],
  renderHTML: ({ HTMLAttributes }) => ["div", { ...HTMLAttributes, "data-type": "effectCallout" }, 0],
  addNodeView: () =>
    EffectUiNodeView.make({ name: "effectCallout", attrs: CalloutAttrs, component: Callout, content: true, onMount })
})

// The same card in plain DOM, to time against.
export const PlainCounter = Node.create({
  name: "plainCounter",
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => ({ label: { default: "hello" } }),
  parseHTML: () => [{ tag: "div[data-type='plainCounter']" }],
  renderHTML: ({ HTMLAttributes }) => ["div", { ...HTMLAttributes, "data-type": "plainCounter" }],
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
      destroy: () => button.removeEventListener("click", onClick)
    }
  }
})

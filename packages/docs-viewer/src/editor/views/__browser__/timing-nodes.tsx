import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Node } from "@tiptap/core"
import type { NodeView } from "@tiptap/pm/view"
import { NodeViewWrapper, ReactNodeViewRenderer, type ReactNodeViewProps } from "@tiptap/react"
import { Schema } from "effect"
import { useState } from "react"
import * as EffectUiNodeView from "../effect-ui-node-view"

// One node shape on every side: a label from the `label` attr, and a button with its own count.

const TimingAttrs = Schema.Struct({ label: Schema.String })
const TimingMessage = UiSchema.TaggedEnum({ ClickedIncrement: {} })

const TimingCard = Html.component({
  name: "TimingCard",
  props: EffectUiNodeView.props(TimingAttrs),
  model: Schema.Struct({ count: Schema.Number }),
  message: TimingMessage,
}).make({
  init: () => ({ count: 0 }),
  update: { ClickedIncrement: ($) => $.evolve({ count: (count) => count + 1 }) },
  view: (h, model) =>
    h.div.children(
      h.span.attr("data-testid", "label").children(h.props.attrs.label),
      h.button.attr("type", "button").on("click", TimingMessage.ClickedIncrement()).children(`Count: ${model.count}`),
    ),
})

export const timingMounts: Array<EffectUiNodeView.Mounted> = []

const atom = (name: string) => ({
  name,
  group: "block",
  atom: true,
  selectable: true,
  addAttributes: () => ({ label: { default: "hello" } }),
  parseHTML: () => [{ tag: `div[data-type='${name}']` }],
  renderHTML: ({ HTMLAttributes }: { HTMLAttributes: Record<string, unknown> }) =>
    ["div", { ...HTMLAttributes, "data-type": name }] as const,
})

export const EffectTiming = Node.create({
  ...atom("effectTiming"),
  addNodeView: () =>
    EffectUiNodeView.make({
      name: "effectTiming",
      attrs: TimingAttrs,
      component: TimingCard,
      dom: { "data-type": "effectTiming" },
      onMount: (mounted) => void timingMounts.push(mounted),
    }),
})

const ReactTimingView = ({ node }: ReactNodeViewProps) => {
  const [count, setCount] = useState(0)
  return (
    <NodeViewWrapper data-type="reactTiming" contentEditable={false}>
      <div>
        <span data-testid="label">{String(node.attrs["label"])}</span>
        <button type="button" onClick={() => setCount((c) => c + 1)}>{`Count: ${count}`}</button>
      </div>
    </NodeViewWrapper>
  )
}

// Counts live React node views, so the unmount phase can wait for every destroy.
export const reactLive = { count: 0 }
const reactRenderer = ReactNodeViewRenderer(ReactTimingView)
export const ReactTiming = Node.create({
  ...atom("reactTiming"),
  addNodeView: () => (props) => {
    const view = reactRenderer(props) as NodeView
    reactLive.count++
    const destroy = view.destroy?.bind(view)
    view.destroy = () => {
      destroy?.()
      reactLive.count--
    }
    return view
  },
})

export const PlainTiming = Node.create({
  ...atom("plainTiming"),
  addNodeView: () => ({ node }): NodeView => {
    const dom = document.createElement("div")
    dom.dataset["type"] = "plainTiming"
    dom.contentEditable = "false"
    const inner = document.createElement("div")
    const label = document.createElement("span")
    label.dataset["testid"] = "label"
    label.textContent = node.attrs["label"]
    const button = document.createElement("button")
    button.type = "button"
    let count = 0
    button.textContent = "Count: 0"
    const onClick = () => void (button.textContent = `Count: ${++count}`)
    button.addEventListener("click", onClick)
    inner.append(label, button)
    dom.append(inner)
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

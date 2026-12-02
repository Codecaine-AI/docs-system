import { describe, expect, test } from "bun:test"
import { Component, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { Effect, Schema, type Scope } from "effect"
import { mountComponent } from "../../effect-ui/testing/mount"
import * as EffectUiNodeView from "./effect-ui-node-view"

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect))

const CardAttrs = Schema.Struct({ label: Schema.String, size: Schema.NumberFromString })
const CardEvents = EffectUiNodeView.events(CardAttrs)
const CardMessage = UiSchema.TaggedEnum({ ClickedRename: {}, ClickedUndo: {} })
const Card = Html.component({
  name: "Card",
  props: EffectUiNodeView.props(CardAttrs),
  model: Schema.Null,
  message: CardMessage,
  events: CardEvents,
}).make({
  init: () => null,
  update: {
    ClickedRename: ($) => $.emit(CardEvents.RequestedAttrs({ attrs: { ...$.props.attrs, label: `${$.props.attrs.label}!` } })),
    ClickedUndo: ($) => $.emit(CardEvents.RequestedEditorAction({ action: "undo" })),
  },
  view: (h) =>
    EffectUiNodeView.NodeViewWrapper(h).attr("data-doc-node", h.props.node).children(
      h.span.attr("data-testid", "label").children(`${h.props.attrs.label} ${h.props.attrs.size} ${h.props.editable}`),
      h.button.attrs({ type: "button", "data-testid": "rename" }).on("click", CardMessage.ClickedRename()).children("Rename"),
    ),
})

const { Host, Message } = EffectUiNodeView.host({ name: "docCard", attrs: CardAttrs, component: Card })
const valid = { _tag: "Valid" as const, attrs: { label: "a", size: 2 } }
const props = (initialState: typeof valid | { _tag: "Invalid"; issue: string }) => ({
  view: 7,
  initialState,
  editable: true,
  context: {},
})

describe("the host of a node view", () => {
  test("story: the node's new attrs replace the ones in the Model", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(Host, props(valid))
      expect(s.model.state).toEqual(valid)
      s.send(Message.ChangedNodeAttrs({ state: { _tag: "Valid", attrs: { label: "b", size: 3 } } }))
      expect(s.model.state).toEqual({ _tag: "Valid", attrs: { label: "b", size: 3 } })
      s.send(Message.ChangedNodeAttrs({ state: { _tag: "Invalid", issue: "bad" } }))
      expect(s.model.state).toEqual({ _tag: "Invalid", issue: "bad" })
    })))

  test("story: a write and an editor action run as the editor's Commands, for this node view", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(Host, props(valid))
      s.send(Message.RequestedAttrsNode({ attrs: { label: "a!", size: "2" } }))
        .expectExact(EffectUiNodeView.WriteNodeAttrs.make({ view: 7, attrs: { label: "a!", size: "2" } }))
        .resolve(EffectUiNodeView.WriteNodeAttrs, Component.noop)
      s.send(Message.RequestedEditorActionNode({ action: "undo" }))
        .expectExact(EffectUiNodeView.RunEditorAction.make({ action: "undo" }))
        .resolve(EffectUiNodeView.RunEditorAction, Component.noop)
    })))

  test("draws the node component with its decoded attrs, and follows props without a remount", async () => {
    const mounted = await mountComponent(Host, props(valid))
    const wrapper = mounted.container.firstElementChild!
    expect(wrapper.getAttribute("data-node-view-wrapper")).toBe("")
    expect(wrapper.getAttribute("data-doc-node")).toBe("docCard")
    expect(wrapper.querySelector('[data-testid="label"]')!.textContent).toBe("a 2 true")
    await mounted.setProps({ ...props(valid), editable: false })
    expect(mounted.container.firstElementChild).toBe(wrapper)
    expect(wrapper.querySelector('[data-testid="label"]')!.textContent).toBe("a 2 false")
    await mounted.unmount()
  })

  test("attrs that did not decode show the fallback", async () => {
    const mounted = await mountComponent(Host, props({ _tag: "Invalid", issue: "label is missing" }))
    const fallback = mounted.container.querySelector('[data-testid="node-view-fallback"]')!
    expect(fallback.getAttribute("role")).toBe("alert")
    expect(fallback.getAttribute("contenteditable")).toBe("false")
    expect(fallback.textContent).toBe("This docCard block has data it cannot show.")
    await mounted.unmount()
  })
})

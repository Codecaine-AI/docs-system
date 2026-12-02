import { Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema, Stream } from "effect"
import * as EffectUiNodeView from "../effect-ui-node-view"

export const CounterCardAttrs = Schema.Struct({ label: Schema.String })
const CounterCardEvents = EffectUiNodeView.events(CounterCardAttrs)

const CounterCardMessage = UiSchema.TaggedEnum({ ClickedIncrement: {}, ClickedRename: {}, ClickedFocus: {}, Ticked: {} })

// The card's own state is the count. The label comes from the node's attrs, as props, and
// Rename writes a new label back to the doc.
export const CounterCard = Html.component({
  name: "CounterCard",
  props: EffectUiNodeView.props(CounterCardAttrs),
  model: Schema.Struct({ count: Schema.Number, ticks: Schema.Number }),
  message: CounterCardMessage,
  events: CounterCardEvents,
}).make({
  init: () => ({ count: 0, ticks: 0 }),
  update: {
    ClickedIncrement: ($) => $.evolve({ count: (count) => count + 1 }),
    ClickedRename: ($) => $.emit(CounterCardEvents.RequestedAttrs({ attrs: { label: `${$.props.attrs.label}!` } })),
    ClickedFocus: ($) => $.emit(CounterCardEvents.RequestedEditorAction({ action: "focus" })),
    Ticked: ($) => $.evolve({ ticks: (ticks) => ticks + 1 }),
  },
  // A Subscription that runs for the card's whole life, so each mount holds a live fiber
  // and the leak check can see that unmount ends it.
  subscriptions: () => [
    Subscription.make("heartbeat", null, () => Stream.tick("100 millis").pipe(Stream.as(CounterCardMessage.Ticked()))),
  ],
  view: (h, model) =>
    h.div.attr("class", "counter-card").children(
      h.span.attr("data-testid", "label").children(h.props.attrs.label),
      " ",
      h.button.attrs({ type: "button", "data-testid": "increment" })
        .on("click", CounterCardMessage.ClickedIncrement())
        .children(`Count: ${model.count}`),
      " ",
      h.button.attrs({ type: "button", "data-testid": "rename" })
        .on("click", CounterCardMessage.ClickedRename())
        .children("Rename"),
      " ",
      h.button.attrs({ type: "button", "data-testid": "focus-editor" })
        .on("click", CounterCardMessage.ClickedFocus())
        .children("Focus"),
      h.span.attr("data-testid", "editable").children(h.props.editable ? "editable" : "read-only"),
      h.span.attr("data-testid", "context").children(h.props.context.resolveAssetSrc?.("asset") ?? "no context"),
      h.span.attrs({ "data-testid": "ticks", hidden: "" }).children(String(model.ticks)),
    ),
})

import { UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Schema } from "effect"
import * as EffectUiNodeView from "../effect-ui-node-view"

export const CalloutAttrs = Schema.Struct({ tone: Schema.Literals(["info", "warn"]) })
const CalloutEvents = EffectUiNodeView.events(CalloutAttrs)
const CalloutMessage = UiSchema.TaggedEnum({ ClickedTone: {} })

// Effect UI draws the chrome. ProseMirror keeps the body: NodeViewContent puts the node's
// contentDOM in the body element.
export const Callout = Html.component({
  name: "Callout",
  props: EffectUiNodeView.props(CalloutAttrs),
  model: Schema.Null,
  message: CalloutMessage,
  events: CalloutEvents,
}).make({
  init: () => null,
  update: {
    ClickedTone: ($) =>
      $.emit(CalloutEvents.RequestedAttrs({ attrs: { tone: $.props.attrs.tone === "info" ? "warn" : "info" } })),
  },
  view: (h) =>
    h.div.attrs({ class: `callout callout-${h.props.attrs.tone}`, "data-testid": "callout" }).children(
      h.div.attrs({ class: "callout-chrome", contenteditable: "false" }).children(
        h.span.attr("data-testid", "tone").children(h.props.attrs.tone),
        " ",
        h.button.attrs({ type: "button", "data-testid": "tone-toggle" })
          .on("click", CalloutMessage.ClickedTone())
          .children("Toggle tone"),
      ),
      h.div.attrs({ class: "callout-body", "data-testid": "callout-body" })
        .children(EffectUiNodeView.NodeViewContent(h, h.props.view)),
    ),
})

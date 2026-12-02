// The page of useViewerMotion.browser.test.ts: a preview button that opens a full-screen
// viewer. The viewer grows out of the preview (AnimateViewer), closes on Escape
// (ViewerEscape) or its Close button, shrinks back, and leaves when the motion reports.
import { Mount, UiSchema } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../effect-ui/testing/probes"
import { AnimateViewer, ViewerEscape } from "./useViewerMotion"

const Message = UiSchema.TaggedEnum({
  ClickedPreview: {},
  ClickedClose: {},
  PressedViewerEscape: {},
  FinishedViewerClose: {},
})

const Viewer = Html.component({
  name: "Viewer",
  model: Schema.Struct({ open: Schema.Boolean, closing: Schema.Boolean }),
  message: Message,
}).make({
  init: () => ({ open: false, closing: false }),
  update: {
    ClickedPreview: ($) => $.evolve({ open: true, closing: false }),
    ClickedClose: ($) => $.evolve({ closing: true }),
    PressedViewerEscape: ($) => $.evolve({ closing: true }),
    FinishedViewerClose: ($) => $.evolve({ open: false, closing: false }),
  },
  subscriptions: ({ model }) => [ViewerEscape(model.open && !model.closing, Message.PressedViewerEscape())],
  view: (h, model) =>
    h.div.children(
      h.button.id("preview").attr("type", "button").style({ position: "absolute", left: "40px", top: "300px", width: "120px", height: "80px" })
        .on("click", Message.ClickedPreview()).children(h.span.class("thumb").children("diagram")),
      model.open &&
        h.div
          .attr("role", "dialog")
          .attr("data-docs-viewer", "")
          .style({ position: "fixed", inset: "0", transformOrigin: "top left", background: "white" })
          .onMount(AnimateViewer({ origin: "#preview", closing: model.closing, content: ".expanded", target: ".thumb", contentAspect: null })
            .pipe(Mount.map(() => Message.FinishedViewerClose())))
          .children(
            h.header.children(h.button.attr("type", "button").on("click", Message.ClickedClose()).children("Close")),
            h.div.class("expanded").style({ width: "400px", height: "300px" }).children("diagram"),
          ),
    ),
})

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined
const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential")
    await Effect.runPromise(BrowserHost.mountEffect(Viewer, {}, container, { head: false }).pipe(Scope.provide(scope)))
  },
  /** The running animations: on the viewer, and in all. */
  animations: () => {
    const viewer = document.querySelector("[data-docs-viewer]")
    const all = document.getAnimations()
    return { viewer: all.filter((animation) => (animation.effect as KeyframeEffect | null)?.target === viewer).length, all: all.length }
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

// The page of outline-spy.browser.test.ts: a document scroller with three headings (the last
// one too short to reach the top), and an
// outline that tracks it with TrackOutlineSpy and scrolls it with ScrollToOutlineSection.
import { Mount, UiSchema } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../../effect-ui/testing/probes"
import { OutlineList } from "./OutlineList"
import type { DocOutlineSection } from "./outline-model"
import { ScrollToOutlineSection, TrackOutlineSpy } from "./outline-spy"

const sections: ReadonlyArray<DocOutlineSection> = [
  { blockId: "intro", label: "Intro", depth: 1 },
  { blockId: "install", label: "Install", depth: 2 },
  { blockId: "usage", label: "Usage", depth: 2 },
]
const scrollerSelector = "[data-testid='scroller']"

const PageMessage = UiSchema.TaggedEnum({
  ChangedActiveSection: { blockId: Schema.NullOr(Schema.String) },
  ClickedSection: { blockId: Schema.String },
})

const OutlinePage = Html.component({
  name: "OutlinePage",
  model: Schema.Struct({ activeBlockId: Schema.NullOr(Schema.String) }),
  message: PageMessage,
}).make({
  init: () => ({ activeBlockId: null }),
  update: {
    ChangedActiveSection: ($, { blockId }) => $.evolve({ activeBlockId: blockId }),
    ClickedSection: ($, { blockId }) =>
      $.evolve({ activeBlockId: blockId }).run(ScrollToOutlineSection.make({ blockId, sections, scrollerSelector })),
  },
  view: (h, model) =>
    h.div.attr("data-active", model.activeBlockId ?? "none").children(
      h.div
        .attr("data-testid", "scroller")
        .style({ height: "300px", overflowY: "auto", position: "relative" })
        .children(
          sections.map((section) =>
            h.section.key(section.blockId).style({ height: section.blockId === "usage" ? "200px" : "600px" }).children(
              h.h2.attr("data-block-id", section.blockId).style({ margin: "0", height: "24px" }).children(section.label),
            )
          ),
        ),
      OutlineList(h, {
        sections,
        activeBlockId: model.activeBlockId,
        onSelectSection: (blockId) => PageMessage.ClickedSection({ blockId }),
      }).onMount(
        TrackOutlineSpy({ sections, scrollerSelector, activeBlockId: model.activeBlockId }).pipe(
          Mount.map((blockId) => PageMessage.ChangedActiveSection({ blockId })),
        ),
      ),
    ),
})

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined
const scroller = () => document.querySelector<HTMLElement>(scrollerSelector)!

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential")
    await Effect.runPromise(BrowserHost.mountEffect(OutlinePage, {}, container, { head: false }).pipe(Scope.provide(scope)))
  },
  scrollTo: (top: number) => void scroller().scrollTo({ top, behavior: "instant" }),
  scrollTop: () => Math.round(scroller().scrollTop),
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

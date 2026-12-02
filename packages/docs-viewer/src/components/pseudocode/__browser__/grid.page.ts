// The page of PseudocodeGrid.browser.test.ts: one pseudocode block, drawn by its descriptor, in
// a #root whose width the test sets.
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../../../effect-ui/testing/probes"
import { descriptors } from "../descriptor"

const BlockProps = Schema.Struct({ text: Schema.String })
const Block = Html.component({ name: "Block", props: BlockProps, model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div.children(
      descriptors[0]!.render(
        h,
        { id: "p", type: "pseudocode", props: {}, text: [{ insert: h.props.text }], children: [] },
        { renderText: () => null, renderChildren: () => null, renderMarkdown: () => null },
      ),
    ),
})

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined

const api = {
  mount: async (text: string) => {
    scope = Scope.makeUnsafe("sequential")
    await Effect.runPromise(BrowserHost.mountEffect(Block, { text }, container, { head: false }).pipe(Scope.provide(scope)))
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
  },
  setWidth: (px: number) => void (container.style.width = `${px}px`),
  /** The grid's data-notes, and which rows moved their comment under the line. */
  placement: () => ({
    notes: document.querySelector(".docs-pseudo-grid")?.getAttribute("data-notes") ?? null,
    below: Array.from(document.querySelectorAll(".docs-pseudo-row")).map((row) => row.hasAttribute("data-note-below")),
  }),
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

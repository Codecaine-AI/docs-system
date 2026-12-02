// The page of disclosure.browser.test.ts: one disclosure whose <details> has the SyncDisclosureExpanded mount.
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../effect-ui/testing/probes"
import { DISCLOSURE_STYLE, DisclosureChevron, SyncDisclosureExpanded } from "./disclosure"

const Operation = Html.component({ name: "Operation", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div.children(
      h.el("style").children(DISCLOSURE_STYLE),
      h.details.attr("data-disclosure", "true").onMount(SyncDisclosureExpanded()).children(
        h.summary.children(DisclosureChevron(h), "getDoc(path)"),
        h.p.attr("data-testid", "body").children("Reads one doc."),
      ),
    ),
})

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential")
    await Effect.runPromise(BrowserHost.mountEffect(Operation, {}, container, { head: false }).pipe(Scope.provide(scope)))
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

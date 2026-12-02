// The page of tree-rows.browser.test.ts: a file tree with nested color groups, whose rows
// container has the HighlightColorGroup mount.
import { BrowserHost, Html } from "@effect/ui/html"
import type { DocBlock } from "@codecaine-ai/docs-model/doc-schema"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../../../effect-ui/testing/probes"
import { descriptors } from "../../file-tree/descriptor"

const block = {
  id: "tree",
  type: "file-tree",
  props: {
    entries: [
      { path: "a/", color: "blue" },
      { path: "a/x.ts" },
      { path: "a/in/", color: "pink" },
      { path: "a/in/y.ts" },
      { path: "b.ts" },
    ],
  },
  children: [],
} as unknown as DocBlock

const Tree = Html.component({ name: "Tree", model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div.children(
      descriptors[0]!.render(h, block, { renderText: () => null, renderChildren: () => null, renderMarkdown: () => null }),
    ),
})

let scope: Scope.Closeable | undefined
const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential")
    await Effect.runPromise(BrowserHost.mountEffect(Tree, {}, document.getElementById("root")!, { head: false }).pipe(Scope.provide(scope)))
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
  },
  /** Which rows carry the hover wash, top to bottom. */
  active: () => [...document.querySelectorAll(".docs-tree__row")].map((row) => row.hasAttribute("data-color-active")),
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

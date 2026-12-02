// The page of ProcessOutlineDocsBlock.browser.test.ts: a column of process outlines, some in
// one run, through the descriptor's own view, so the EqualizeOutlineWidth mount runs.
import type { Renderer } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { parseProcessOutline } from "@codecaine-ai/docs-model"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../../../effect-ui/testing/probes"
import { ProcessOutlineDocsBlock } from "../ProcessOutlineDocsBlock"

const PageProps = Schema.Struct({ blocks: Schema.Array(Schema.Struct({ id: Schema.String, notation: Schema.NullOr(Schema.String) })) })
type PageProps = typeof PageProps.Type

// A block with no notation is a paragraph between outlines.
const OutlinePage = Html.component({ name: "OutlinePage", props: PageProps, model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.main.children(
      h.props.blocks.map(({ id, notation }) =>
        notation === null
          ? h.p.key(id).children("prose between runs")
          : h.div.key(id).class("lane").children(ProcessOutlineDocsBlock(h, { id, steps: parseProcessOutline(notation) }))
      ),
    ),
})

let scope: Scope.Closeable | undefined
let root: Renderer.Root<unknown, never, PageProps> | undefined

const api = {
  mount: async (props: PageProps) => {
    scope = Scope.makeUnsafe("sequential")
    root = await Effect.runPromise(
      (BrowserHost.mountEffect(OutlinePage, props, document.getElementById("root")!, { head: false }) as Effect.Effect<
        Renderer.Root<unknown, never, PageProps>,
        never,
        Scope.Scope
      >).pipe(Scope.provide(scope)),
    )
  },
  setProps: (props: PageProps) => root?.setProps(props),
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
    root = undefined
  },
  /** Each outline's inline width, by block id. */
  widths: () =>
    Object.fromEntries(
      [...document.querySelectorAll<HTMLElement>('[data-docs-block-type="process-outline"]')].map((section) => [
        section.getAttribute("data-source-id"),
        section.querySelector<HTMLElement>(".docs-process-outline")!.style.width,
      ]),
    ),
  styles: () => document.querySelectorAll("#docs-process-outline-style").length,
  counts: () => ({
    nodes: document.getElementsByTagName("*").length - document.querySelectorAll("#docs-process-outline-style").length,
    listeners: listenerCounts(),
  }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

// The page of PageTransition.browser.test.ts: a transition whose page is a list of rows
// with an input. The test moves between pages and reads what each painted frame showed.
import type { Renderer } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../effect-ui/testing/probes"
import { PageTransition } from "./PageTransition"

const HostProps = Schema.Struct({ pageKey: Schema.String, ready: Schema.Boolean })
type HostProps = typeof HostProps.Type

const Host = Html.component({ name: "Host", props: HostProps, model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    PageTransition(h, {
      props: { pageKey: h.props.pageKey, ready: h.props.ready, className: "page" },
      slots: {
        children: [
          h.article.attr("data-testid", "page").children(
            h.h1(`Page ${h.props.pageKey}`),
            h.input.attr("data-testid", "field").attr("aria-label", `Field ${h.props.pageKey}`),
          ),
        ],
      },
    }),
})

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined
let root: Renderer.Root<unknown, never, HostProps> | undefined
let frames: Array<{ phase: string | null; text: string }> = []
let sampling = 0
const sample = () => {
  const node = container.querySelector<HTMLElement>("[data-docs-page-transition]")
  frames.push({ phase: node?.getAttribute("data-docs-page-transition") ?? null, text: node?.textContent ?? "" })
  sampling = requestAnimationFrame(sample)
}

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential")
    root = await Effect.runPromise(
      BrowserHost.mountEffect(Host, { pageKey: "A", ready: true }, container, { head: false }).pipe(Scope.provide(scope)),
    ) as Renderer.Root<unknown, never, HostProps>
  },
  record: () => {
    frames = []
    sampling = requestAnimationFrame(sample)
  },
  stop: () => {
    cancelAnimationFrame(sampling)
    return frames
  },
  set: (props: HostProps) => root?.setProps(props),
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
    root = undefined
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

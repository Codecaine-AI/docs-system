// The page of CodeShell.browser.test.ts: a 40-line code shell with one annotated run on lines
// 30-31, whose active pair the test sets as a prop.
import { BrowserHost, Html } from "@effect/ui/html"
import type { Renderer } from "@effect/ui"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../../../effect-ui/testing/probes"
import { annotationLineRuns } from "../annotations"
import { CodeShell } from "../CodeShell"

const CODE = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n")
const ANNOTATIONS = [{ lines: "30-31", note: "Deep note." }]

const ShellProps = Schema.Struct({ activeIndex: Schema.NullOr(Schema.Number), hoverIndex: Schema.NullOr(Schema.Number) })
const Shell = Html.component({ name: "Shell", props: ShellProps, model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    CodeShell(h, {
      languageLabel: null,
      copyText: CODE,
      lineCount: 40,
      annotations: ANNOTATIONS,
      annotationRuns: annotationLineRuns(40, ANNOTATIONS),
      activeIndex: h.props.activeIndex,
      hoverIndex: h.props.hoverIndex,
      children: [h.pre.children(h.code.children(CODE))],
    }),
})

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined
let root: Renderer.Root<unknown, never, typeof ShellProps.Type> | undefined

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential")
    root = await Effect.runPromise(
      BrowserHost.mountEffect(Shell, { activeIndex: null, hoverIndex: null }, container, { head: false }).pipe(Scope.provide(scope)),
    ) as typeof root
  },
  setProps: (props: typeof ShellProps.Type) => root?.setProps(props),
  scrollTop: () => document.querySelector<HTMLElement>("[data-code-scroll]")!.scrollTop,
  resetScroll: () => void (document.querySelector<HTMLElement>("[data-code-scroll]")!.scrollTop = 0),
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
    root = undefined
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

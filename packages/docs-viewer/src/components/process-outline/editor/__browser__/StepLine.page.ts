// The page of StepLine.browser.test.ts: one focused step line, whose text, adopt revision and
// caret request come in as props, so the test drives the island's EditLine mount directly.
import type { Renderer } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../../../../effect-ui/testing/probes"
import { CaretRequest, StepLine } from "../StepLine"

const IslandProps = Schema.Struct({ text: Schema.String, adoptRevision: Schema.Number, caret: Schema.NullOr(CaretRequest) })
type IslandProps = typeof IslandProps.Type

const Island = Html.component({ name: "Island", props: IslandProps, model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div.children(
      StepLine(h, {
        node: { text: h.props.text, depth: 0, note: false, trace: false, children: [] },
        path: [0, 1],
        focused: true,
        selected: false,
        adoptRevision: h.props.adoptRevision,
        caret: h.props.caret,
      }),
    ),
})

let scope: Scope.Closeable | undefined
let root: Renderer.Root<unknown, never, IslandProps> | undefined
const island = () => document.querySelector<HTMLElement>("[data-process-outline-step]")
const placed: Array<string> = []
document.addEventListener("process-outline-caret-placed", (event) => placed.push((event.target as HTMLElement).getAttribute("data-process-outline-step") ?? ""))

const api = {
  mount: async (props: IslandProps) => {
    scope = Scope.makeUnsafe("sequential")
    root = await Effect.runPromise(
      (BrowserHost.mountEffect(Island, props, document.getElementById("root")!, { head: false }) as Effect.Effect<
        Renderer.Root<unknown, never, IslandProps>,
        never,
        Scope.Scope
      >).pipe(Scope.provide(scope)),
    )
  },
  setProps: (props: IslandProps) => root?.setProps(props),
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
    root = undefined
  },
  /** Types into the island the way the browser does, without committing anything. */
  typeLocally: (text: string) => {
    const element = island()!
    element.textContent = text
  },
  state: () => {
    const element = island()
    const selection = window.getSelection()
    let offset: number | null = null
    if (element && selection && selection.rangeCount > 0 && element.contains(selection.getRangeAt(0).startContainer)) {
      const probe = document.createRange()
      probe.selectNodeContents(element)
      probe.setEnd(selection.getRangeAt(0).startContainer, selection.getRangeAt(0).startOffset)
      offset = probe.toString().length
    }
    return {
      text: element?.textContent ?? null,
      editing: element?.getAttribute("data-process-outline-step-editing") ?? null,
      label: element?.getAttribute("aria-label") ?? null,
      focused: document.activeElement === element,
      offset,
      placed: [...placed],
    }
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

// The page of usePanZoom.browser.test.ts: a 600x400 viewport over a 400x200 content layer,
// drawn by a host through the PanZoom parts, with the zoom buttons and the readout.
import type { Renderer } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../effect-ui/testing/probes"
import { PanZoom } from "./usePanZoom"

const HostProps = Schema.Struct({ enabled: Schema.Boolean })
type HostProps = typeof HostProps.Type

const Host = Html.component({ name: "Host", props: HostProps, model: Schema.Null, message: Schema.Never }).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    h.div.children(
      PanZoom(h, {
        props: { contentWidth: 400, contentHeight: 200, enabled: h.props.enabled },
        view: (panZoom) =>
          h.section.children(
            panZoom.zoomOut(h.button).attr("aria-label", "Zoom out").children("−"),
            h.output.attr("aria-label", "Zoom level").children(`${panZoom.zoomPercent}%`),
            panZoom.zoomIn(h.button).attr("aria-label", "Zoom in").children("+"),
            panZoom.fit(h.button).children("Fit"),
            panZoom.viewport(h.div)
              .attr("data-testid", "viewport")
              .style({ position: "relative", width: "600px", height: "400px", overflow: "hidden" })
              .children(
                panZoom.content(h.div).attr("data-testid", "content").children(
                  h.div.style({ width: "400px", height: "200px", background: "#ccc" }).children("diagram"),
                ),
              ),
          ),
      }),
    ),
})

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined
let root: Renderer.Root<unknown, never, HostProps> | undefined
let styleWrites = 0
const observer = new MutationObserver((records) => { styleWrites += records.length })

const api = {
  mount: async (enabled: boolean) => {
    scope = Scope.makeUnsafe("sequential")
    root = await Effect.runPromise(
      BrowserHost.mountEffect(Host, { enabled }, container, { head: false }).pipe(Scope.provide(scope)),
    ) as Renderer.Root<unknown, never, HostProps>
  },
  set: (enabled: boolean) => root?.setProps({ enabled }),
  transform: () => document.querySelector<HTMLElement>("[data-testid='content']")!.style.transform,
  /** Counts the content's style writes while `count` pointer moves fire in one task. */
  burst: async (count: number) => {
    const content = document.querySelector<HTMLElement>("[data-testid='content']")!
    const viewport = document.querySelector<HTMLElement>("[data-testid='viewport']")!
    styleWrites = 0
    observer.observe(content, { attributes: true, attributeFilter: ["style"] })
    const at = (x: number) => ({ pointerId: 7, button: 0, clientX: x, clientY: 100, bubbles: true })
    viewport.dispatchEvent(new PointerEvent("pointerdown", at(100)))
    for (let i = 1; i <= count; i++) viewport.dispatchEvent(new PointerEvent("pointermove", at(100 + i)))
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await new Promise((resolve) => setTimeout(resolve, 50))
    viewport.dispatchEvent(new PointerEvent("pointerup", at(100 + count)))
    observer.disconnect()
    return styleWrites
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
    root = undefined
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

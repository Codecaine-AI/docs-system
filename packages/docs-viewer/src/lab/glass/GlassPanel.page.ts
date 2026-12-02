// The page of GlassPanel.browser.test.ts: the panel in a 500px positioned region, with a body
// of `rows` 30px rows. The test sets the tab and the rows, and reads the widths it reported.
import { UiSchema } from "@effect/ui"
import type { Renderer } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../../effect-ui/testing/probes"
import { GlassPanel, GlassPanelEvents, LabPanelTab } from "./GlassPanel"

const RegionProps = Schema.Struct({ tab: LabPanelTab, rows: Schema.Number, height: Schema.Number })
type RegionProps = typeof RegionProps.Type
const RegionMessage = UiSchema.TaggedEnum({ ForwardedPanel: { event: GlassPanelEvents } })

const Region = Html.component({ name: "Region", props: RegionProps, model: Schema.Null, message: RegionMessage, events: GlassPanelEvents }).make({
  init: () => null,
  update: { ForwardedPanel: ($, { event }) => $.emit(event) },
  view: (h) =>
    h.div.attr("data-testid", "region").style({ position: "relative", height: `${h.props.height}px`, width: "800px" }).children(
      GlassPanel(h, {
        props: { tab: h.props.tab },
        slots: {
          children: [
            h.div.children(
              Array.from({ length: h.props.rows }, (_, index) => h.div.key(String(index)).style({ height: "30px" }).children(`row ${index}`)),
            ),
          ],
        },
        onEmit: (event) => RegionMessage.ForwardedPanel({ event }),
      }),
    ),
})

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined
let root: Renderer.Root<unknown, never, RegionProps> | undefined
let props: RegionProps = { tab: "edit", rows: 2, height: 500 }
const widths: Array<number> = []
const panel = () => document.querySelector<HTMLElement>("[data-lab-dock]")!

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential")
    root = await Effect.runPromise(
      BrowserHost.mountEffect(Region, props, container, {
        head: false,
        onEmit: (event: GlassPanelEvents) => void (event._tag === "ChangedWidth" && widths.push(event.width)),
      }).pipe(Scope.provide(scope)),
    ) as Renderer.Root<unknown, never, RegionProps>
  },
  set: (next: Partial<RegionProps>) => {
    props = { ...props, ...next }
    root?.setProps(props)
  },
  panel: () => ({ height: panel().style.height, opacity: panel().style.opacity, transform: panel().style.transform }),
  boxHeight: () => Math.round(panel().getBoundingClientRect().height),
  widths: () => widths,
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
    root = undefined
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

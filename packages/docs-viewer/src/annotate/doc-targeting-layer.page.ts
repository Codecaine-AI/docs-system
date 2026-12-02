// The page of doc-targeting-layer.browser.test.ts: one DocTargetingLayer around two paragraphs,
// under a host that fills its slot and records its events.
import { UiSchema, type Renderer } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../effect-ui/testing/probes"
import { DocTargetingLayer, DocTargetingLayerEvents, type DocTargetingLayerProps } from "./doc-targeting-layer"

const CONTENT = "First paragraph to target.\n\nSecond paragraph with a marked phrase."

const HostProps = Schema.Struct({
  layer: Schema.declare((value: unknown): value is DocTargetingLayerProps => typeof value === "object" && value !== null),
})
type HostProps = typeof HostProps.Type
const HostMessage = UiSchema.TaggedEnum({ ForwardedLayer: { event: DocTargetingLayerEvents } })
const Host = Html.component({ name: "Host", props: HostProps, model: Schema.Null, message: HostMessage, events: DocTargetingLayerEvents }).make({
  init: () => null,
  update: { ForwardedLayer: ($, { event }) => $.emit(event) },
  view: (h) =>
    DocTargetingLayer(h, {
      props: h.props.layer,
      slots: {
        children: [
          h.p.attr("id", "first").children("First paragraph to target."),
          h.p.attr("id", "second").children("Second paragraph with a marked phrase."),
        ],
      },
      onEmit: (event) => HostMessage.ForwardedLayer({ event }),
    }),
})

const annotation = {
  id: "a1",
  intent: "change_request",
  status: "queued",
  document_path: "docs/page.mdx",
  anchor: { document_path: "docs/page.mdx", content_hash: "hash", text_quote: "a marked phrase" },
}

const layer = (mode: "select" | "pinpoint", extra?: Partial<DocTargetingLayerProps>): DocTargetingLayerProps => ({
  mode,
  content: CONTENT,
  contentHash: "hash",
  documentPath: "docs/page.mdx",
  className: "docs-markdown target-root",
  annotations: [annotation],
  ...extra,
})

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined
let root: Renderer.Root<unknown, never, HostProps> | undefined
const emitted: Array<string> = []
const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

const rectOf = (element: Element | null) => {
  if (!element) return null
  const rect = element.getBoundingClientRect()
  return { top: Math.round(rect.top), left: Math.round(rect.left), width: Math.round(rect.width), height: Math.round(rect.height) }
}

const api = {
  mount: async (mode: "select" | "pinpoint") => {
    scope = Scope.makeUnsafe("sequential")
    root = (await Effect.runPromise(
      BrowserHost.mountEffect(Host, { layer: layer(mode) }, container, {
        head: false,
        onEmit: (event: DocTargetingLayerEvents) => void emitted.push(event._tag),
      }).pipe(Scope.provide(scope)),
    )) as Renderer.Root<unknown, never, HostProps>
    await settle()
  },
  setMode: async (mode: "select" | "pinpoint") => {
    root?.setProps({ layer: layer(mode) })
    await settle()
  },
  selectText: (id: string) => {
    const range = document.createRange()
    range.selectNodeContents(document.getElementById(id)!)
    const selection = window.getSelection()!
    selection.removeAllRanges()
    selection.addRange(range)
  },
  selectionText: () => window.getSelection()?.toString() ?? "",
  rect: (selector: string) => rectOf(document.querySelector(selector)),
  hovered: () => Array.from(document.querySelectorAll(".docs-target-hovered")).map((element) => element.id),
  marks: () => Array.from(document.querySelectorAll("mark[data-docs-annotation-id]")).map((mark) => mark.textContent),
  focused: () => document.activeElement?.tagName ?? null,
  emitted: () => emitted,
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
    root = undefined
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

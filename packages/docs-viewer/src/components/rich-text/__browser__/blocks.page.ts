// The page of the rich-text blocks' browser checks: one block at a time,
// mounted with BrowserHost the way the read renderer draws it, and the
// functions the tests call.
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Metric, Schema, Scope } from "effect"
import { fiberCounts, fiberMetrics, listenerCounts, timerCount } from "../../../effect-ui/testing/probes"
import { Fragment } from "../../../effect-ui/view"
import type { DocBlockRenderContext } from "../../../render/block-registry"
import { AppEmbedBlock } from "../AppEmbedDocsBlock"
import type { AppEmbedHost, AppEmbedRef } from "../app-embed-host"
import { HtmlBlock } from "../html"
import { imageDescriptor } from "../image"
import { ImageGrid } from "../image-grid"
import { VideoBlock } from "../VideoDocsBlock"

const svg = (fill: string, width = 800, height = 500) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="${fill}"/></svg>`)}`

// An app host with a change channel per app, as the docs app's dev servers have.
const listeners = new Map<string, Set<() => void>>()
let version = 0
const appHost: AppEmbedHost = {
  resolve: (ref: AppEmbedRef) =>
    ref.app === "missing" ? null : { src: `data:text/html,<p id="app">App ${ref.app} v${version}</p>` },
  subscribe: (ref, onChange) => {
    const set = listeners.get(ref.app) ?? new Set()
    set.add(onChange)
    listeners.set(ref.app, set)
    return () => void set.delete(onChange)
  },
}

const ctx: DocBlockRenderContext<never> = {
  renderText: () => null,
  renderChildren: () => null,
  renderMarkdown: (_h, markdown) => markdown,
}

const Blocks = Html.component({
  name: "Blocks",
  props: Schema.Struct({ kind: Schema.String }),
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) => {
    switch (h.props.kind) {
      case "app":
        return Fragment(h, {
          slots: {
            children: [
              AppEmbedBlock(h, { id: "first", app: "graph", view: "map", title: "First", height: 300, host: appHost }),
              AppEmbedBlock(h, { id: "second", app: "board", title: "Second", height: 300, host: appHost }),
              AppEmbedBlock(h, { id: "third", app: "missing", title: "Third", host: appHost }),
            ],
          },
        })
      case "html":
        return h.div.style({ width: "640px" }).children(
          HtmlBlock(h, {
            props: { title: "Tall", html: '<div id="art" style="width:600px;height:1600px;background:linear-gradient(#ddd,#999)">Tall artifact</div>' },
          }),
        )
      case "image":
        return h.div.style({ width: "640px" }).children(
          imageDescriptor.render(h, { id: "image", type: "image", props: { src: svg("#36c"), alt: "Blue", caption: "Blue box" }, children: [] }, ctx),
          ImageGrid(h, { images: [{ src: svg("#c33", 400, 300), heading: "Red" }, { src: svg("#3c3", 400, 300), heading: "Green", caption: "Green box" }], columns: 2 }),
        )
      default:
        return VideoBlock(h, {
          props: { id: "video", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ", title: "Walkthrough", caption: "A video." },
        })
    }
  },
})

let scope: Scope.Closeable | undefined
const api = {
  mount: async (kind: string) => {
    scope = Scope.makeUnsafe("sequential")
    await Effect.runPromise(
      BrowserHost.mountEffect(Blocks, { kind }, document.getElementById("root")!, { head: false }).pipe(
        Effect.provideService(Metric.FiberRuntimeMetrics, fiberMetrics),
        Scope.provide(scope),
      ),
    )
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
  },
  /** The host reports that `app` changed: a rebuild, a moved port. */
  changeApp: (app: string) => {
    version += 1
    for (const listener of [...(listeners.get(app) ?? [])]) listener()
  },
  appListeners: (app: string) => listeners.get(app)?.size ?? 0,
  counts: () => ({
    nodes: document.getElementsByTagName("*").length,
    listeners: listenerCounts(),
    timers: timerCount(),
    fibers: fiberCounts().live,
    bodyOverflow: document.body.style.overflow,
  }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

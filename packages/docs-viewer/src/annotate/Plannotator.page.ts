// The page of Plannotator.browser.test.ts: the Effect UI Plannotator hosting the React
// AnnotationPanel, with callbacks that record what the panel asked for.
import type { Renderer } from "@effect/ui"
import { BrowserHost } from "@effect/ui/html"
import type { DocAnnotation } from "@codecaine-ai/docs-model/annotations-schema"
import { Effect, Exit, Scope } from "effect"
import { listenerCounts } from "../effect-ui/testing/probes"
import { Plannotator, type PlannotatorEvents, type PlannotatorProps } from "./Plannotator"

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined
let root: Renderer.Root<unknown, never, PlannotatorProps> | undefined
const calls: Array<unknown> = []
const emitted: Array<PlannotatorEvents> = []

const annotation: DocAnnotation = {
  id: "c1",
  target: { kind: "block", blockId: "p1" },
  body: "Please clarify this.",
  intent: "agent-request",
  author: "ford",
  status: "open",
  createdAt: "2026-07-01T00:00:00.000Z",
}

const props = (withAnnotation: boolean): PlannotatorProps => ({
  annotations: withAnnotation ? [annotation] : [],
  document: null,
  selection: { kind: "block", blockId: "p1", label: "Intro" },
  onAddAnnotation: async (input) => void calls.push({ add: input }),
  onResolveAnnotation: async (id) => void calls.push({ resolve: id }),
  onRunAgent: async (id) => {
    calls.push({ run: id })
    return { ok: false, detail: "Agent unavailable." }
  },
})

const api = {
  mount: async () => {
    scope = Scope.makeUnsafe("sequential")
    root = (await Effect.runPromise(
      BrowserHost.mountEffect(Plannotator, props(false), container, {
        head: false,
        onEmit: (event: PlannotatorEvents) => void emitted.push(event),
      }).pipe(Scope.provide(scope)),
    )) as Renderer.Root<unknown, never, PlannotatorProps>
  },
  addAnnotation: async () => {
    root?.setProps(props(true))
    await new Promise((resolve) => setTimeout(resolve, 20))
  },
  calls: () => calls,
  emitted: () => emitted.map((event) => event._tag),
  hostDisplay: () => getComputedStyle(container.firstElementChild!).display,
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
    root = undefined
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

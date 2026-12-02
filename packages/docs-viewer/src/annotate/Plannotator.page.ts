// The page of Plannotator.browser.test.ts: a host around the Effect UI Plannotator. A click on a
// block selects it, and the host's callbacks keep the annotations, as a docs host does.
import type { Renderer } from "@effect/ui"
import { BrowserHost } from "@effect/ui/html"
import type { DocAnnotation } from "@codecaine-ai/docs-model/annotations-schema"
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema"
import { Effect, Exit, Scope } from "effect"
import { listenerCounts, timerCount } from "../effect-ui/testing/probes"
import { Plannotator, type PlannotatorEvents, type PlannotatorProps, type PlannotatorSelection } from "./Plannotator"

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined
let root: Renderer.Root<unknown, never, PlannotatorProps> | undefined
const calls: Array<unknown> = []
const emitted: Array<PlannotatorEvents> = []
let annotations: Array<DocAnnotation> = []
let selection: PlannotatorSelection | null = null
let next = 1

const doc: DocDocument = {
  schemaVersion: 1,
  id: "doc-1",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p1", "p2"] },
    p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Intro paragraph." }], children: [] },
    p2: { id: "p2", type: "paragraph", props: {}, text: [{ insert: "Second paragraph." }], children: [] },
  },
}

const render = () => root?.setProps(props())

// The host's callbacks keep one identity, as PlannotatorProps asks.
const onAddAnnotation: PlannotatorProps["onAddAnnotation"] = async (input) => {
  calls.push({ add: input })
  annotations = [
    ...annotations,
    { id: `a${next++}`, ...input, author: "ford", status: "open", createdAt: "2026-12-02T00:00:00.000Z" },
  ]
  render()
}
const onResolveAnnotation: PlannotatorProps["onResolveAnnotation"] = async (id) => {
  calls.push({ resolve: id })
  annotations = annotations.map((each) => (each.id === id ? { ...each, status: "resolved" } : each))
  render()
}
const onRunAgent: NonNullable<PlannotatorProps["onRunAgent"]> = async (id) => {
  calls.push({ run: id })
  annotations = annotations.map((each) =>
    each.id === id ? { ...each, agentRun: { sessionId: "s1", patchId: "patch-1", summary: "Tightened it.", changedIds: ["p1"] } } : each,
  )
  render()
  return { ok: true, summary: "Tightened it.", patchId: "patch-1", changedIds: ["p1"] }
}
const onUndoPatch: NonNullable<PlannotatorProps["onUndoPatch"]> = async (patchId, changedIds) => {
  calls.push({ undo: patchId, changedIds })
  return { ok: false, detail: "The patch is already gone." }
}
const onAddReply: NonNullable<PlannotatorProps["onAddReply"]> = async (id, body) => {
  calls.push({ reply: id, body })
  annotations = annotations.map((each) =>
    each.id === id ? { ...each, replies: [...(each.replies ?? []), { id: "r1", author: "ford", body, createdAt: "2026-12-02T00:00:00.000Z" }] } : each,
  )
  render()
}

const props = (): PlannotatorProps => ({
  annotations,
  document: doc,
  selection,
  focusesTargets: true,
  onAddAnnotation,
  onResolveAnnotation,
  onRunAgent,
  onUndoPatch,
  onAddReply,
})

// A click on a block selects it.
const onBlockClick = (event: MouseEvent) => {
  const block = (event.target as Element).closest<HTMLElement>("[data-block-id]")
  if (block === null) return
  selection = { kind: "block", blockId: block.dataset.blockId!, label: block.textContent ?? "" }
  render()
}

const api = {
  mount: async () => {
    document.addEventListener("click", onBlockClick)
    scope = Scope.makeUnsafe("sequential")
    root = (await Effect.runPromise(
      BrowserHost.mountEffect(Plannotator, props(), container, {
        head: false,
        onEmit: (event: PlannotatorEvents) => {
          emitted.push(event)
          if (event._tag === "RequestedClearSelection") {
            selection = null
            render()
          }
        },
      }).pipe(Scope.provide(scope)),
    )) as Renderer.Root<unknown, never, PlannotatorProps>
  },
  calls: () => calls,
  emitted: () => emitted.map((event) => (event._tag === "RequestedFocusTarget" ? { focus: event.target } : event._tag)),
  status: () => annotations.map((each) => `${each.id}:${each.status}`),
  hostDisplay: () => getComputedStyle(container.firstElementChild!).display,
  unmount: async () => {
    document.removeEventListener("click", onBlockClick)
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
    root = undefined
    annotations = []
    selection = null
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts(), timers: timerCount() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

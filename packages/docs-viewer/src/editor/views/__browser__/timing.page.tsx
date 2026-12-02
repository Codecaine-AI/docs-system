// The page of the 100-node timing: one React-hosted editor (useEditor) with the same node
// shape as a ReactNodeViewRenderer node, an EffectUiNodeView node and a plain DOM node view.
import { type Editor } from "@tiptap/core"
import { EditorContent, useEditor } from "@tiptap/react"
import StarterKit from "@tiptap/starter-kit"
import { useEffect } from "react"
import { createRoot } from "react-dom/client"
import { fiberCounts, listenerCounts } from "../../../effect-ui/testing/probes"
import { EffectUiRuntime } from "../effect-ui-node-view"
import { baseKit, hostLayer } from "./host"
import { EffectTiming, PlainTiming, ReactTiming, reactLive, timingMounts } from "./timing-nodes"

let current: Editor | undefined

// The docs-viewer's host shape for every side: React owns the editor through useEditor.
const App = () => {
  const editor = useEditor({
    extensions: [
      StarterKit.configure(baseKit({ undoRedo: false })),
      EffectUiRuntime.configure({ layer: hostLayer }),
      EffectTiming,
      ReactTiming,
      PlainTiming,
    ],
    content: "<p>before</p><p>after</p>",
    immediatelyRender: true,
  })
  useEffect(() => void (current = editor ?? undefined), [editor])
  return <EditorContent editor={editor} />
}
createRoot(document.getElementById("root")!).render(<App />)

// A macrotask with no timer clamp, so polling adds well under a millisecond.
const channel = new MessageChannel()
const waiters: Array<() => void> = []
channel.port1.onmessage = () => waiters.shift()?.()
const tick = () => new Promise<void>((resolve) => (waiters.push(resolve), channel.port2.postMessage(null)))
const until = async (done: () => boolean) => {
  while (!done()) await tick()
}

const N = 100
const labels = (name: string) => document.querySelectorAll(`[data-type='${name}'] [data-testid='label']`)
const allShow = (name: string, text: (i: number) => string) => {
  const list = labels(name)
  if (list.length !== N) return false
  for (let i = 0; i < N; i++) if (list[i]!.textContent !== text(i)) return false
  return true
}
const positions = (name: string) => {
  const out: Array<number> = []
  current!.state.doc.descendants((node, pos) => {
    if (node.type.name === name) out.push(pos)
    return true
  })
  return out
}
const unmounted: Record<string, () => boolean> = {
  plainTiming: () => labels("plainTiming").length === 0,
  reactTiming: () => labels("reactTiming").length === 0 && reactLive.count === 0,
  effectTiming: () => labels("effectTiming").length === 0 && timingMounts.every((m) => m.scope.state._tag === "Closed"),
}

// One iteration of the three phases on one side, in ms.
const phases = async (name: string) => {
  const ed = current!
  const schema = ed.schema
  const at = ed.state.doc.child(0).nodeSize

  let t0 = performance.now()
  ed.view.dispatch(ed.state.tr.insert(at, Array.from({ length: N }, (_, i) => schema.nodes[name]!.create({ label: `a${i}` }))))
  await until(() => allShow(name, (i) => `a${i}`))
  const start = performance.now() - t0

  t0 = performance.now()
  let tr = ed.state.tr
  for (const pos of positions(name)) tr = tr.setNodeAttribute(pos, "label", `b${pos}`)
  const expected = positions(name)
  ed.view.dispatch(tr)
  await until(() => allShow(name, (i) => `b${expected[i]}`))
  const update = performance.now() - t0

  t0 = performance.now()
  const ps = positions(name)
  ed.view.dispatch(ed.state.tr.delete(ps[0]!, ps[ps.length - 1]! + ed.state.doc.nodeAt(ps[ps.length - 1]!)!.nodeSize))
  await until(unmounted[name]!)
  const unmount = performance.now() - t0
  return { start, update, unmount }
}

const api = {
  ready: () => current !== undefined,
  phases,
  counts: () => ({
    domNodes: document.getElementsByTagName("*").length,
    listeners: listenerCounts({ exclude: document.getElementById("root") }),
    fibers: fiberCounts(),
    openScopes: timingMounts.filter((m) => m.scope.state._tag !== "Closed").length,
    mounts: timingMounts.length,
    reactLive: reactLive.count,
  }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

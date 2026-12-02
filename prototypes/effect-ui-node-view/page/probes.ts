// Counts every event listener added and not yet removed, on any target. It loads before the
// editor and Effect UI, so it sees all of their listeners.
type Key = string
const live = new Map<EventTarget, Set<Key>>()
const ids = new WeakMap<object, number>()
let nextId = 0
const keyOf = (type: string, listener: unknown, options: unknown): Key | undefined => {
  if (listener === null || (typeof listener !== "function" && typeof listener !== "object")) return undefined
  let id = ids.get(listener as object)
  if (id === undefined) ids.set(listener as object, (id = ++nextId))
  const capture = typeof options === "boolean" ? options : !!(options as { capture?: boolean } | undefined)?.capture
  return `${type}|${id}|${capture}`
}
const add = EventTarget.prototype.addEventListener
const remove = EventTarget.prototype.removeEventListener
EventTarget.prototype.addEventListener = function (type, listener, options) {
  const key = keyOf(type, listener, options)
  const signal = typeof options === "object" ? options?.signal : undefined
  if (key !== undefined && !signal?.aborted) {
    let set = live.get(this)
    if (set === undefined) live.set(this, (set = new Set()))
    set.add(key)
    signal?.addEventListener("abort", () => live.get(this)?.delete(key), { once: true })
  }
  return add.call(this, type, listener, options)
}
EventTarget.prototype.removeEventListener = function (type, listener, options) {
  const key = keyOf(type, listener, options)
  if (key !== undefined) live.get(this)?.delete(key)
  return remove.call(this, type, listener, options)
}
const isAbortSignal = (t: EventTarget) => typeof AbortSignal !== "undefined" && t instanceof AbortSignal

// `exclude` leaves out one target, such as a React root container, whose listeners React
// adds once and never removes.
export const listenerCounts = (options?: { readonly exclude?: EventTarget }) => {
  let total = 0
  let connected = 0
  for (const [target, set] of live) {
    if (isAbortSignal(target) || target === options?.exclude) continue
    total += set.size
    const node = target as Partial<Node>
    if (target === window || target === document || node.isConnected === true) connected += set.size
  }
  return { total, connected }
}

let fibersStarted = 0
let fibersEnded = 0
export const fiberMetrics = {
  recordFiberStart: () => void fibersStarted++,
  recordFiberEnd: () => void fibersEnded++
}
export const fiberCounts = () => ({ started: fibersStarted, ended: fibersEnded, live: fibersStarted - fibersEnded })

;(globalThis as any).__probes = { listenerCounts, fiberCounts, fiberMetrics }

// Each detached target that still holds listeners, with a short name and the count.
export const detachedTargets = () => {
  const out: Array<{ target: string; count: number }> = []
  for (const [target, set] of live) {
    const node = target as Partial<Element>
    if (isAbortSignal(target) || target === window || target === document || node.isConnected !== false || set.size === 0) continue
    const el = target as Element
    out.push({ target: `${el.tagName ?? el.nodeName}${el.className ? "." + el.className : ""}${el.getAttribute?.("data-type") ? "[" + el.getAttribute("data-type") + "]" : ""}${el.getAttribute?.("data-node-view-wrapper") !== undefined && el.hasAttribute?.("data-node-view-wrapper") ? "[wrapper]" : ""}`, count: set.size })
  }
  return out
}
;(globalThis as any).__probes.detachedTargets = detachedTargets

// Each listener on a connected target, as "target event".
export const connectedListeners = (options?: { readonly exclude?: EventTarget }) => {
  const out: Array<string> = []
  for (const [target, set] of live) {
    const node = target as Partial<Element>
    if (isAbortSignal(target) || target === options?.exclude) continue
    if (!(target === window || target === document || node.isConnected === true)) continue
    const name = target === window ? "window" : target === document ? "document" : `${(target as Element).tagName}#${(target as Element).id}`
    for (const key of set) out.push(`${name} ${key.split("|")[0]}`)
  }
  return out.sort()
}
;(globalThis as any).__probes.connectedListeners = connectedListeners

// The leak probes of a browser check. The page built by `openBrowserCheck` loads this module
// before every other one, so it sees each listener and timer the page adds.
//
// - listeners: every event listener added and not yet removed, on any target.
// - timers: every timeout and interval set and not yet fired or cleared.
// - fibers: every Effect fiber started and not yet ended, for a runtime that has
//   `fiberMetricsLayer` (or the `fiberMetrics` service) in its context.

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
const isAbortSignal = (target: EventTarget) => typeof AbortSignal !== "undefined" && target instanceof AbortSignal
const isConnected = (target: EventTarget) =>
  target === window || target === document || (target as Partial<Node>).isConnected === true

/**
 * The live listeners: all of them, and those on a connected target. `exclude` leaves out one
 * target, such as a React root container, whose listeners React adds once and never removes.
 */
export const listenerCounts = (options?: { readonly exclude?: EventTarget | null }) => {
  let total = 0
  let connected = 0
  for (const [target, set] of live) {
    if (isAbortSignal(target) || target === options?.exclude) continue
    total += set.size
    if (isConnected(target)) connected += set.size
  }
  return { total, connected }
}

/** Each detached target that still holds listeners, with a short name and the count. */
export const detachedTargets = () => {
  const out: Array<{ target: string; count: number }> = []
  for (const [target, set] of live) {
    if (isAbortSignal(target) || isConnected(target) || set.size === 0) continue
    const element = target as Partial<Element>
    const type = element.getAttribute?.("data-type")
    const slot = element.hasAttribute?.("data-react-slot") ? "[data-react-slot]" : ""
    out.push({
      target: `${element.tagName ?? element.nodeName}${element.className ? `.${element.className}` : ""}${type ? `[${type}]` : ""}${slot}`,
      count: set.size,
    })
  }
  return out
}

/** Each listener on a connected target, as "target event". */
export const connectedListeners = (options?: { readonly exclude?: EventTarget | null }) => {
  const out: Array<string> = []
  for (const [target, set] of live) {
    if (isAbortSignal(target) || target === options?.exclude || !isConnected(target)) continue
    const name = target === window
      ? "window"
      : target === document
      ? "document"
      : `${(target as Element).tagName}#${(target as Element).id}`
    for (const key of set) out.push(`${name} ${key.split("|")[0]}`)
  }
  return out.sort()
}

const timers = new Set<unknown>()
const setT = globalThis.setTimeout
const clearT = globalThis.clearTimeout
const setI = globalThis.setInterval
const clearI = globalThis.clearInterval
globalThis.setTimeout = ((handler: TimerHandler, ms?: number, ...rest: Array<unknown>) => {
  const id = setT(() => {
    timers.delete(id)
    if (typeof handler === "function") handler(...rest)
  }, ms)
  timers.add(id)
  return id
}) as unknown as typeof setTimeout
globalThis.clearTimeout = ((id?: number) => {
  timers.delete(id)
  return clearT(id)
}) as unknown as typeof clearTimeout
globalThis.setInterval = ((...args: Parameters<typeof setInterval>) => {
  const id = setI(...args)
  timers.add(id)
  return id
}) as unknown as typeof setInterval
globalThis.clearInterval = ((id?: number) => {
  timers.delete(id)
  return clearI(id)
}) as unknown as typeof clearInterval

/** The timeouts and intervals set and not yet fired or cleared. */
export const timerCount = () => timers.size

let fibersStarted = 0
let fibersEnded = 0

/** The `Metric.FiberRuntimeMetrics` service that counts fibers. Provide it to the runtime under test. */
export const fiberMetrics = {
  recordFiberStart: () => void fibersStarted++,
  recordFiberEnd: () => void fibersEnded++,
}
export const fiberCounts = () => ({ started: fibersStarted, ended: fibersEnded, live: fibersStarted - fibersEnded })

const probes = { listenerCounts, detachedTargets, connectedListeners, timerCount, fiberCounts, fiberMetrics }
;(globalThis as unknown as { __probes: typeof probes }).__probes = probes

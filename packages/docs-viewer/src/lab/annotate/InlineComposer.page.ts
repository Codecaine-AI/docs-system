// The page of InlineComposer.browser.test.ts: one composer, mounted with or without a prefilled note.
import { BrowserHost } from "@effect/ui/html"
import { Effect, Exit, Scope } from "effect"
import { listenerCounts } from "../../effect-ui/testing/probes"
import { InlineComposer, type InlineComposerEvents } from "./InlineComposer"

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined
const emitted: Array<InlineComposerEvents> = []

const api = {
  mount: async (initialValue?: string) => {
    scope = Scope.makeUnsafe("sequential")
    await Effect.runPromise(
      BrowserHost.mountEffect(InlineComposer, initialValue === undefined ? {} : { initialValue }, container, {
        head: false,
        onEmit: (event: InlineComposerEvents) => void emitted.push(event),
      }).pipe(Scope.provide(scope)),
    )
  },
  caret: () => {
    const textarea = document.querySelector("textarea")!
    return { focused: document.activeElement === textarea, start: textarea.selectionStart, end: textarea.selectionEnd, length: textarea.value.length }
  },
  emitted: () => emitted,
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

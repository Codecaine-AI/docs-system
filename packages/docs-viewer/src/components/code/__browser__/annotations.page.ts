// The page of CodeAnnotations.browser.test.ts: one annotated read code block, mounted with the
// props the test gives, in a #root whose width the test sets.
import { BrowserHost } from "@effect/ui/html"
import { Effect, Exit, Scope } from "effect"
import { listenerCounts } from "../../../effect-ui/testing/probes"
import { AnnotatedCodeBlock, type AnnotatedCodeBlockProps } from "../CodeAnnotations"

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined

const api = {
  mount: async (props: AnnotatedCodeBlockProps) => {
    scope = Scope.makeUnsafe("sequential")
    await Effect.runPromise(BrowserHost.mountEffect(AnnotatedCodeBlock, props, container, { head: false }).pipe(Scope.provide(scope)))
  },
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
  },
  setWidth: (px: number) => void (container.style.width = `${px}px`),
  /** Each note's margin-top, and the top of the first line it explains, relative to the note's top. */
  alignment: () =>
    Array.from(container.querySelectorAll<HTMLElement>("[data-code-notes] > [data-annotation-note]")).map((note) => note.style.marginTop),
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

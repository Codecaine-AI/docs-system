// The page of notes-below.browser.test.ts: rows with a side note, in a box whose width the test sets.
import { Mount, UiSchema } from "@effect/ui"
import { BrowserHost, Html } from "@effect/ui/html"
import { Effect, Exit, Schema, Scope } from "effect"
import { listenerCounts } from "../effect-ui/testing/probes"
import { MeasureNotesBelow } from "./notes-below"

// Side by side, the row and its note need 300px.
const crowded = (el: HTMLElement) => el.scrollWidth > el.clientWidth

const RowsMessage = UiSchema.TaggedEnum({ MeasuredNotesBelow: { below: Schema.Boolean } })
let renders = 0

const Rows = Html.component({
  name: "Rows",
  model: Schema.Struct({ notesBelow: Schema.Boolean }),
  message: RowsMessage,
}).make({
  init: () => ({ notesBelow: false }),
  update: { MeasuredNotesBelow: ($, { below }) => $.evolve({ notesBelow: below }) },
  view: (h, model) => {
    renders++
    return h.div
      .attrs({ "data-testid": "rows", "data-notes-below": String(model.notesBelow) })
      .style({ display: "flex", flexDirection: model.notesBelow ? "column" : "row", overflow: "hidden" })
      .onMount(MeasureNotesBelow({ below: model.notesBelow, crowded }).pipe(
        Mount.map((below) => RowsMessage.MeasuredNotesBelow({ below })),
      ))
      .children(
        h.div.style({ flex: "none", width: "180px" }).children("row"),
        h.div.style({ flex: "none", width: "120px" }).children("note"),
      )
  },
})

const container = document.getElementById("root")!
let scope: Scope.Closeable | undefined

const api = {
  mount: async (width: number) => {
    container.style.width = `${width}px`
    scope = Scope.makeUnsafe("sequential")
    await Effect.runPromise(BrowserHost.mountEffect(Rows, {}, container, { head: false }).pipe(Scope.provide(scope)))
  },
  resize: (width: number) => void (container.style.width = `${width}px`),
  renders: () => renders,
  unmount: async () => {
    if (scope !== undefined) await Effect.runPromise(Scope.close(scope, Exit.void))
    scope = undefined
  },
  counts: () => ({ nodes: document.getElementsByTagName("*").length, listeners: listenerCounts() }),
}
;(globalThis as unknown as { __t: typeof api }).__t = api

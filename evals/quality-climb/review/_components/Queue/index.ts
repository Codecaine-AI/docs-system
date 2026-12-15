import { Command, Component } from "@effect/ui"
import { Html, HtmlCommand } from "@effect/ui/html"
import { Effect, Schema } from "effect"
import type { Batch } from "../../catalog"
import { count, Draft, firstUnanswered, key, nextBatch, Progress, Receipt, restore } from "../../progress"
import { detail, focus, Message, Model, type State } from "./model"
import { render } from "./view"
import "./styles.css"

// The catalog is validated and embedded by build.ts. The API only returns votes.
const batches: Batch[] = JSON.parse(document.getElementById("catalog")!.textContent!)

export function initial(receipts: readonly Receipt[], hosted: boolean): State {
  let saved = true
  const progress = batches.map(batch => {
    let stored = null
    let local = null
    try {
      stored = localStorage.getItem(key(batch))
      if (!hosted) local = localStorage.getItem(key(batch) + "/finished")
    } catch { saved = false }
    return restore(batch, local ? [Schema.decodeUnknownSync(Receipt)(JSON.parse(local))] : receipts, stored)
  })
  const next = nextBatch(progress)
  return { progress, hosted, screen: "queue", panel: next < 0 ? "Backlog" : "Batches", active: Math.max(0, next), index: 0,
    busy: false, saved, view: "Both", error: "" }
}

const Save = Command.make("Review/Save", { args: Draft }, draft => Effect.sync(() => {
  try {
    localStorage.setItem(key(batches.find(b => b.id === draft.batch)!), JSON.stringify(draft))
    return Message.Saved({ saved: true })
  } catch { return Message.Saved({ saved: false }) }
}))
const Download = Command.make("Review/Download", { args: { items: Schema.Array(Progress) } }, ({ items }) =>
  Effect.sync(() => {
    const blob = new Blob([JSON.stringify({ version: 1, reviews: items }, null, 2)], { type: "application/json" })
    const a = document.createElement("a")
    a.href = URL.createObjectURL(blob)
    a.download = "docs-writing-reviews.json"
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 1000)
    return Component.noop
  }))
const Refresh = Command.make("Review/Refresh", {}, () => Effect.sync(() => {
  location.reload()
  return Component.noop
}))

class Submit extends Command.Service<Submit>()("Review/Submit", {
  args: { receipt: Receipt, hosted: Schema.Boolean }, success: Message,
}) {
  static readonly layer = this.toLayer(Effect.succeed(({ receipt, hosted }: { receipt: Receipt, hosted: boolean }) =>
    Effect.tryPromise(async () => {
      const body = JSON.stringify(receipt)
      if (!hosted) {
        localStorage.setItem(key(batches.find(b => b.id === receipt.batch)!) + "/finished", body)
        return Message.Finished()
      }
      const result = await fetch("/api/reviews", {
        method: "POST", body, headers: { "Content-Type": "application/json" },
        redirect: "error", signal: AbortSignal.timeout(15000),
      })
      if (result.status === 409) return Message.Failed({ error: "Another tab submitted different choices. Copy your answers below before reloading." })
      if (result.status !== 200) throw Error("No receipt")
      Schema.decodeUnknownSync(Schema.Struct({ ok: Schema.Literal(true) }))(await result.json())
      return Message.Finished()
    }).pipe(Effect.catch(() => Effect.succeed(Message.Failed({
      error: hosted ? "Could not confirm submission. Retry to check the same choices." : "Storage unavailable. Download your choices before leaving.",
    }))))
  ))
}

const move = Command.asNoop(HtmlCommand.Focus.make({ ref: focus }))
const showBatch = Command.asNoop(HtmlCommand.ScrollIntoView.make({ ref: detail, options: { block: "nearest" } }))
function edit(state: State, changes: Partial<Draft["pairs"][number]>) {
  const { active, index, progress } = state
  const draft = progress[active].draft
  const pairs = draft.pairs.map((p, i) => i === index ? { ...p, ...changes } : p)
  const updated = { ...draft, pairs }
  return {
    draft: updated,
    progress: progress.map((p, i) => i === active ? { ...p, draft: updated } : p),
  }
}

const QueueView = Html.component({
  name: "WritingReview", props: Model, model: Model, message: Message,
}).make({
  init: $ => $.props,
  update: {
    ChosePanel: ($, { panel }) => $.evolve({ panel }),
    Home: $ => $.model.busy ? $.model : $.evolve({ screen: "queue", error: "",
      panel: $.model.screen === "sent" && nextBatch($.model.progress) < 0 ? "Backlog" : "Batches", active:
      $.model.screen === "sent" ? Math.max(0, nextBatch($.model.progress)) : $.model.active }).run(move),
    Select: ($, { active }) => $.evolve({ active, panel: "Batches" }).run(showBatch),
    Open: $ => {
      const index = firstUnanswered($.model.progress[$.model.active].draft)
      return $.evolve({ screen: index === -1 ? "recap" : "read", index: Math.max(index, 0), view: "Both", error: "" }).run(move)
    },
    Read: ($, { index }) => $.model.busy ? $.model : $.evolve({ screen: "read", index, view: "Both", error: "" }).run(move),
    Switch: ($, { view }) => $.evolve({ view }),
    Comment: ($, { comment }) => {
      if ($.model.progress[$.model.active].finished) return $.model
      const { draft, progress } = edit($.model, { comment })
      return $.evolve({ progress }).run(Save.make(draft))
    },
    Vote: ($, { preference }) => {
      const { active, index, progress: previous } = $.model
      if (previous[active].finished || $.model.screen !== "read") return $.model
      const { draft, progress } = edit($.model, { preference })
      const following = draft.pairs.findIndex((row, i) => i > index && !row.preference)
      const next = following < 0 ? firstUnanswered(draft) : following
      return $.evolve({ progress, index: next < 0 ? index : next, view: "Both",
        screen: next < 0 ? "recap" : "read" }).run(Save.make(draft)).run(move)
    },
    Saved: ($, { saved }) => $.evolve({ saved }),
    Recap: $ => $.evolve({ screen: "recap" }).run(move),
    Submit: $ => {
      const { draft, finished } = $.model.progress[$.model.active]
      if (finished || $.model.busy || $.model.screen !== "recap" || count(draft) !== draft.pairs.length) return $.model
      return $.evolve({ busy: true, error: "" }).run(Submit.make({
        receipt: Schema.decodeUnknownSync(Receipt)(draft), hosted: $.model.hosted,
      }))
    },
    Failed: ($, { error }) => $.evolve({ busy: false, error }),
    Finished: $ => $.evolve({ screen: "sent", busy: false, progress:
      $.model.progress.map((p, i) => i === $.model.active ? { ...p, finished: true } : p) }).run(move),
    Export: $ => $.run(Download.make({ items: $.model.progress })),
    Reload: $ => $.run(Refresh.make({})),
  },
  view: (h, state) => render(h, state, batches),
})
export const Queue = QueueView.pipe(Component.provide(Submit.layer))

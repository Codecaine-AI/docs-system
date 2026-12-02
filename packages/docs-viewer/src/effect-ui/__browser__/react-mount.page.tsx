// The page of react-mount.browser.test.ts: a React app whose entries mount an Effect UI
// component with `useEffectUiMount`, with React content inside it through `ReactSlot`.
import { Subscription, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Layer, Metric, Schema, Stream } from "effect"
import { createContext, useContext, useId, useMemo } from "react"
import { flushSync } from "react-dom"
import { createRoot, type Root } from "react-dom/client"
import { ReactSlot, useEffectUiMount, useReactSlots, type ReactSlots } from "../react-mount"
import { detachedTargets, fiberCounts, fiberMetrics, listenerCounts, timerCount } from "../testing/probes"
import { Fragment } from "../view"

const SlotsData = Schema.declare((value: unknown): value is ReactSlots => typeof value === "object" && value !== null)

const BoardProps = Schema.Struct({ title: Schema.String, rows: Schema.Array(Schema.String), slots: SlotsData })
const BoardMessage = UiSchema.TaggedEnum({ ClickedRow: { row: Schema.String }, Ticked: {} })
const BoardEvents = UiSchema.TaggedEnum({ PickedRow: { row: Schema.String } })

const Theme = createContext("no theme")
const Badge = ({ row }: { row: string }) => <em data-testid="badge">{`${useContext(Theme)}:${row}`}</em>

// A root of siblings with a Model, a Subscription that holds a fiber, handlers, and React
// content in each row.
const Board = Html.component({
  name: "Board",
  props: BoardProps,
  model: Schema.Struct({ ticks: Schema.Number }),
  message: BoardMessage,
  events: BoardEvents,
}).make({
  init: () => ({ ticks: 0 }),
  update: {
    ClickedRow: ($, { row }) => $.emit(BoardEvents.PickedRow({ row })),
    Ticked: ($) => $.evolve({ ticks: (ticks) => ticks + 1 }),
  },
  subscriptions: () => [
    Subscription.make("heartbeat", null, () => Stream.tick("50 millis").pipe(Stream.as(BoardMessage.Ticked()))),
  ],
  view: (h, model) =>
    Fragment(h, {
      slots: {
        children: [
          h.h2.attr("data-testid", "title").children(h.props.title),
          h.span.attrs({ "data-testid": "ticks", hidden: "" }).children(String(model.ticks)),
          ...h.props.rows.map((row) =>
            h.button.key(row).attrs({ type: "button", "data-row": row }).on("click", BoardMessage.ClickedRow({ row })).children(
              row,
              ReactSlot(h, { key: "badge", slots: h.props.slots, render: () => <Badge row={row} /> }),
            )
          ),
        ],
      },
    }),
})

const picked: Array<string> = []
const fibers = Layer.succeed(Metric.FiberRuntimeMetrics, fiberMetrics)

// A React mount entry: it renders the host element main had, and mounts the component inside.
const BoardEntry = ({ title, rows }: { title: string; rows: ReadonlyArray<string> }) => {
  const key = useId()
  const { slots, portals } = useReactSlots()
  const stable = useMemo(() => rows, [rows.join("|")])
  const ref = useEffectUiMount({
    component: Board,
    schema: BoardProps,
    props: { title, rows: stable, slots },
    onEmit: (event) => picked.push(event.row),
    layer: fibers,
    key,
  })
  return (
    <>
      <section ref={ref} className="board" data-board={title} />
      {portals}
    </>
  )
}

const container = document.getElementById("root")!
let root: Root | undefined
type Board = { title: string; rows: ReadonlyArray<string> }
const show = (theme: string, boards: ReadonlyArray<Board>) => {
  // React attaches its own event listeners to the root's container once, and keeps them.
  root ??= createRoot(container)
  flushSync(() =>
    root!.render(
      <Theme.Provider value={theme}>
        {boards.map((board, index) => <BoardEntry key={index} title={board.title} rows={board.rows} />)}
      </Theme.Provider>,
    )
  )
}

const api = {
  show,
  // Whether the Effect UI tree is in the document in the same task as the React render.
  showAndCount: (theme: string, boards: ReadonlyArray<Board>) => {
    show(theme, boards)
    return document.querySelectorAll("section.board > [data-testid='title']").length
  },
  unmount: () => {
    flushSync(() => root?.unmount())
    root = undefined
  },
  picked: () => picked,
  mark: () => void ((document.querySelector("section.board") as unknown as { __mark: string }).__mark = "same"),
  marked: () => (document.querySelector("section.board") as unknown as { __mark?: string }).__mark,
  // React adds its event listeners to each portal container, here each React slot, and never
  // removes them. A removed slot is detached and collectable, so its listeners are counted apart.
  counts: () => {
    const detached = detachedTargets()
    const slots = detached.filter((entry) => entry.target.includes("[data-react-slot]"))
    const onSlots = slots.reduce((sum, entry) => sum + entry.count, 0)
    const all = listenerCounts({ exclude: container })
    return {
      nodes: document.getElementsByTagName("*").length,
      listeners: { connected: all.connected, total: all.total - onSlots },
      detachedNotSlots: detached.length - slots.length,
      timers: timerCount(),
      fibers: fiberCounts().live,
    }
  },
}
;(globalThis as unknown as { __t: typeof api }).__t = api

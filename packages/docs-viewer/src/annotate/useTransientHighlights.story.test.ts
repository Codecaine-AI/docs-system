import { describe, expect, test } from "bun:test"
import { Command, UiSchema } from "@effect/ui"
import { Html } from "@effect/ui/html"
import { Story } from "@effect/ui/testing"
import { Effect, Schema, type Scope } from "effect"
import { mountComponent } from "../effect-ui/testing/mount"
import {
  TransientHighlights,
  WaitBeforeHighlightRelease,
  emptyHighlights,
  flashHighlights,
  highlightedIds,
  releaseHighlights,
} from "./useTransientHighlights"

/**
 * CP9 (TG9.3, D12) changed-id highlight window. A host keeps the set in its Model and runs
 * one WaitBeforeHighlightRelease per flash. The story resolves the waits in any order; the
 * mounted test uses a SHORT window and waits for the clear, with no fake timers.
 */
const Message = UiSchema.TaggedEnum({
  FlashedIds: { ids: Schema.Array(Schema.String) },
  ReleasedHighlights: { ids: Schema.Array(Schema.String) },
})
const HostProps = Schema.Struct({ millis: Schema.Number })
const Host = Html.component({
  name: "Host",
  props: HostProps,
  model: Schema.Struct({ highlights: TransientHighlights }),
  message: Message,
}).make({
  init: () => ({ highlights: emptyHighlights }),
  update: {
    FlashedIds: ($, { ids }) =>
      ids.length === 0
        ? $.model
        : $.evolve({ highlights: (state) => flashHighlights(state, ids) })
          .run(WaitBeforeHighlightRelease.make({ ids, millis: $.props.millis })
            .pipe(Command.map((ids) => Message.ReleasedHighlights({ ids })))),
    ReleasedHighlights: ($, { ids }) => $.evolve({ highlights: (state) => releaseHighlights(state, ids) }),
  },
  view: (h, model) =>
    h.div.children(
      h.button.attr("type", "button").on("click", Message.FlashedIds({ ids: ["h1", "obj-1"] })).children("flash"),
      h.output.children([...highlightedIds(model.highlights)].join(",")),
    ),
})

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect))

describe("transient highlights", () => {
  test("re-flashing an id keeps it lit until every window that holds it ends (refcounted)", () => {
    let state = flashHighlights(emptyHighlights, ["h1"])
    state = flashHighlights(state, ["h1", "h2"])
    expect([...highlightedIds(state)].sort()).toEqual(["h1", "h2"])
    state = releaseHighlights(state, ["h1"])
    expect([...highlightedIds(state)].sort()).toEqual(["h1", "h2"])
    state = releaseHighlights(state, ["h1", "h2"])
    expect(highlightedIds(state).size).toBe(0)
    expect(flashHighlights(state, [])).toBe(state)
  })

  test("story: each flash runs its own wait, and its release ends only its own hold", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(Host, { millis: 2000 })
      const first = WaitBeforeHighlightRelease.make({ ids: ["h1"], millis: 2000 })
      const second = WaitBeforeHighlightRelease.make({ ids: ["h1", "h2"], millis: 2000 })
      s.send(Message.FlashedIds({ ids: ["h1"] })).expectExact(first).keepPending(first)
      s.send(Message.FlashedIds({ ids: ["h1", "h2"] })).expectExact(first, second).keepPending(second)
      s.resolve(first, ["h1"])
      expect([...highlightedIds(s.model.highlights)].sort()).toEqual(["h1", "h2"])
      s.resolve(second, ["h1", "h2"])
      expect(highlightedIds(s.model.highlights).size).toBe(0)
      s.send(Message.FlashedIds({ ids: [] }))
    })))

  test("a flash marks ids at once and clears them after the window", async () => {
    const mounted = await mountComponent(Host, { millis: 25 })
    mounted.container.querySelector("button")!.click()
    await mounted.settle()
    expect(mounted.container.querySelector("output")!.textContent).toBe("h1,obj-1")
    const deadline = Date.now() + 2000
    while (mounted.container.querySelector("output")!.textContent !== "" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(mounted.container.querySelector("output")!.textContent).toBe("")
    await mounted.unmount()
  })
})

import { describe, expect, test } from "bun:test"
import { Story } from "@effect/ui/testing"
import { Effect, type Scope } from "effect"
import { ReferenceChipView, ReferenceChipViewMessage, WaitBeforeTooltip } from "./reference-node"

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect))

const props = {
  attrs: { ref: { kind: "doc" as const, path: "guides/intro" }, label: "Intro", marks: null },
  node: "docReference",
  view: 1,
  editable: true,
  context: {},
}

describe("ReferenceChipView", () => {
  test("story: a hover opens the tooltip after its delay, and leaving closes it", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ReferenceChipView, props)
      s.send(ReferenceChipViewMessage.EnteredChip())
        .expectExact(WaitBeforeTooltip.make({}))
        .resolve(WaitBeforeTooltip, ReferenceChipViewMessage.CompletedWaitBeforeTooltip())
      expect(s.model.tooltipOpen).toBe(true)
      s.send(ReferenceChipViewMessage.LeftChip())
      expect(s.model.tooltipOpen).toBe(false)
    })))

  test("story: a delay that ends after the pointer left opens nothing; focus opens at once", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ReferenceChipView, props)
      s.send(ReferenceChipViewMessage.EnteredChip()).expectExact(WaitBeforeTooltip.make({}))
      s.send(ReferenceChipViewMessage.LeftChip())
      s.resolve(WaitBeforeTooltip, ReferenceChipViewMessage.CompletedWaitBeforeTooltip())
      expect(s.model.tooltipOpen).toBe(false)
      s.send(ReferenceChipViewMessage.FocusedChip())
      expect(s.model.tooltipOpen).toBe(true)
      s.send(ReferenceChipViewMessage.BlurredChip())
      expect(s.model.tooltipOpen).toBe(false)
    })))
})

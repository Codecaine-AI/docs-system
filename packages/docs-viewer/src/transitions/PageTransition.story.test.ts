import { expect, test } from "bun:test"
import { Story } from "@effect/ui/testing"
import { Effect, type Scope } from "effect"
import { PageTransition, PageTransitionMessage as Message } from "./PageTransition"

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect))

test("story: out, wait, reveal and in, with each step accepted only from its phase", () =>
  run(Effect.gen(function*() {
    const s = yield* Story.make(PageTransition, { pageKey: "a" })
    expect(s.model).toEqual({ displayedKey: "a", phase: "idle" })
    // A finish from a fade that is not running changes nothing.
    s.send(Message.FinishedFadeOut())
    s.send(Message.RevealedPage({ pageKey: "b" }))
    expect(s.model).toEqual({ displayedKey: "a", phase: "idle" })
    s.send(Message.StartedFadeOut())
    expect(s.model.phase).toBe("out")
    s.send(Message.FinishedFadeOut())
    expect(s.model.phase).toBe("wait")
    s.send(Message.RevealedPage({ pageKey: "b" }))
    expect(s.model).toEqual({ displayedKey: "b", phase: "in" })
    s.send(Message.FinishedFadeIn())
    expect(s.model).toEqual({ displayedKey: "b", phase: "idle" })
  })))

test("story: returning to the displayed page while it leaves goes back to idle", () =>
  run(Effect.gen(function*() {
    const s = yield* Story.make(PageTransition, { pageKey: "a" })
    s.send(Message.StartedFadeOut())
    s.send(Message.ReturnedToPage())
    expect(s.model).toEqual({ displayedKey: "a", phase: "idle" })
    s.send(Message.StartedFadeOut())
    s.send(Message.FinishedFadeOut())
    s.send(Message.ReturnedToPage())
    expect(s.model.phase).toBe("idle")
  })))

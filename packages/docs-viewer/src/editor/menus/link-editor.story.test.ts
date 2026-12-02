import { describe, expect, test } from "bun:test"
import { Component } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { Effect, type Scope } from "effect"
import { ApplyLink, CloseLinkEditor, LinkEditorPopoverMessage, LinkEditorPopoverNoDeps } from "./link-editor"

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect))

const link = { open: true, from: 2, to: 7, href: "https://old.example" }

describe("LinkEditorPopover", () => {
  test("story: the input starts with the selection's href, and Enter applies what was typed", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(LinkEditorPopoverNoDeps, { session: "s1", link })
      expect(s.model.value).toBe("https://old.example")
      s.send(LinkEditorPopoverMessage.UpdatedUrl({ value: "https://new.example" }))
      s.send(LinkEditorPopoverMessage.PressedEnter())
        .expectExact(ApplyLink.make({ session: "s1", from: 2, to: 7, href: "https://new.example" }))
        .resolve(ApplyLink, Component.noop)
    })))

  test("story: Remove strips the link, and Escape closes without changes", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(LinkEditorPopoverNoDeps, { session: "s1", link })
      s.send(LinkEditorPopoverMessage.PressedRemove())
        .expectExact(ApplyLink.make({ session: "s1", from: 2, to: 7, href: "" }))
        .resolve(ApplyLink, Component.noop)
      s.send(LinkEditorPopoverMessage.PressedEscape())
        .expectExact(CloseLinkEditor.make({ session: "s1", from: 2, to: 7 }))
        .resolve(CloseLinkEditor, Component.noop)
    })))
})

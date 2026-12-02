import { describe, expect, test } from "bun:test"
import { Component } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import { Effect, type Scope } from "effect"
import { CLOSED_SLASH_MENU, PatchSlashMenu, RunSlashCommand, SlashMenuPopoverMessage, SlashMenuPopoverNoDeps } from "./SlashMenu"

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect))

const menu = { ...CLOSED_SLASH_MENU, open: true, from: 2, to: 3 }

// The rows with no query: Text, Heading 1-3, Other Headings (4), Bullet list, ...
describe("SlashMenuPopover", () => {
  test("story: hovering a row selects it, and hovering the submenu row opens its submenu", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(SlashMenuPopoverNoDeps, { session: "s1", menu })
      // The selected row, already selected: nothing to write.
      s.send(SlashMenuPopoverMessage.HoveredRow({ index: 0 }))
      expect(s.pending).toHaveLength(0)
      s.send(SlashMenuPopoverMessage.HoveredRow({ index: 2 }))
        .expectExact(PatchSlashMenu.make({ session: "s1", patch: { selectedIndex: 2, subMenuOpenIndex: null, subSelectedIndex: 0 } }))
        .resolve(PatchSlashMenu, Component.noop)
      s.send(SlashMenuPopoverMessage.HoveredRow({ index: 4 }))
        .expectExact(PatchSlashMenu.make({ session: "s1", patch: { selectedIndex: 4, subMenuOpenIndex: 4, subSelectedIndex: 0 } }))
        .resolve(PatchSlashMenu, Component.noop)
    })))

  test("story: a press runs an action row, opens a submenu row, and runs a submenu row", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(SlashMenuPopoverNoDeps, { session: "s1", menu: { ...menu, subMenuOpenIndex: 4 } })
      s.send(SlashMenuPopoverMessage.PressedRow({ index: 1 }))
        .expectExact(RunSlashCommand.make({ session: "s1", index: 1, subIndex: null }))
        .resolve(RunSlashCommand, Component.noop)
      s.send(SlashMenuPopoverMessage.PressedRow({ index: 4 }))
        .expectExact(PatchSlashMenu.make({ session: "s1", patch: { selectedIndex: 4, subMenuOpenIndex: 4, subSelectedIndex: 0 } }))
        .resolve(PatchSlashMenu, Component.noop)
      s.send(SlashMenuPopoverMessage.PressedSubMenuRow({ index: 2 }))
        .expectExact(RunSlashCommand.make({ session: "s1", index: 4, subIndex: 2 }))
        .resolve(RunSlashCommand, Component.noop)
      s.send(SlashMenuPopoverMessage.PressedPanel())
      expect(s.pending).toHaveLength(0)
    })))
})

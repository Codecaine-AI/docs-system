// Stories of ProcessOutlineNodeView: what each fact the EditOutline mount reports does to
// the caret line, the line range and the island's revisions, and what it asks the editor.
// The behavior suite with the DOM is __tests__/process-outline-editor-view.test.ts, and the
// mounts run in editor-node-view.browser.test.ts.
import { describe, expect, test } from "bun:test"
import { Story } from "@effect/ui/testing"
import { Effect, type Scope } from "effect"
import { AtomNodeViewEvents } from "../../editor/views/atom-node-view"
import { ProcessOutlineNodeView, ProcessOutlineNodeViewMessage as Message } from "./editor-node-view"

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect))

const attrs = { blockId: "po-1", blockProps: { steps: [{ text: "Root" }, { text: "Second" }] }, blockText: null }
const props = { attrs, node: "docProcessOutline", view: 1, editable: true, context: {} }
const next = { steps: [{ text: "Root" }, { text: "Second" }, { text: "" }] }

describe("ProcessOutlineNodeView", () => {
  test("story: a committed plan writes the props once and moves the caret where the plan says", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ProcessOutlineNodeView, props)
      s.send(Message.CommittedPlan({ blockProps: next, caret: { path: [2], offset: 0 } }))
        .emitted(AtomNodeViewEvents.RequestedAttrs({ attrs: { ...attrs, blockProps: next } }))
      // The island under the caret adopts the new text, and places the caret once.
      expect(s.model).toEqual({ focusedPath: [2], range: null, caret: { path: [2], offset: 0, seq: 1 }, caretSeq: 1, adoptRevision: 1 })

      // A background text commit keeps the caret where it is.
      s.send(Message.CommittedPlan({ blockProps: next, caret: "keep" }))
        .emitted(AtomNodeViewEvents.RequestedAttrs({ attrs: { ...attrs, blockProps: next } }))
      expect(s.model.focusedPath).toEqual([2])
      expect(s.model.caretSeq).toBe(1)

      // A plan that took the last step leaves nothing to focus.
      s.send(Message.CommittedPlan({ blockProps: { steps: [] }, caret: "clear" }))
        .emitted(AtomNodeViewEvents.RequestedAttrs({ attrs: { ...attrs, blockProps: { steps: [] } } }))
      expect(s.model).toMatchObject({ focusedPath: null, caret: null })
    })))

  test("story: a caret and a line range replace each other", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ProcessOutlineNodeView, props)
      s.send(Message.FocusedLine({ path: [1], offset: "end" }))
      expect(s.model).toMatchObject({ focusedPath: [1], caret: { path: [1], offset: "end", seq: 1 }, range: null })

      s.send(Message.SelectedLines({ range: { anchor: [0], head: [1] } }))
      expect(s.model).toMatchObject({ focusedPath: null, caret: null, range: { anchor: [0], head: [1] } })

      s.send(Message.FocusedLine({ path: [0], offset: 2 }))
      expect(s.model).toMatchObject({ focusedPath: [0], caret: { path: [0], offset: 2, seq: 2 }, range: null })

      s.send(Message.SelectedLines({ range: { anchor: [0], head: [0] } })).send(Message.ClearedRange())
      expect(s.model.range).toBeNull()
    })))

  test("story: only the focused line's blur leaves it", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ProcessOutlineNodeView, props)
      s.send(Message.FocusedLine({ path: [1], offset: "end" }))
      // The line a click just left blurs after the caret moved on.
      s.send(Message.BlurredLine({ path: [0] }))
      expect(s.model.focusedPath).toEqual([1])
      s.send(Message.BlurredLine({ path: [1] }))
      expect(s.model).toMatchObject({ focusedPath: null, caret: null })
    })))

  test("story: Escape leaves the block and focuses the editor; history keys go to the editor", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ProcessOutlineNodeView, props)
      s.send(Message.FocusedLine({ path: [1], offset: "end" }))
        .send(Message.PressedEscape())
        .emitted(AtomNodeViewEvents.RequestedEditorAction({ action: "focus" }))
      expect(s.model).toMatchObject({ focusedPath: null, caret: null, range: null })

      s.send(Message.SelectedLines({ range: { anchor: [0], head: [1] } }))
        .send(Message.PressedHistoryKey({ action: "undo" }))
        .emitted(AtomNodeViewEvents.RequestedEditorAction({ action: "undo" }))
      expect(s.model.range).toBeNull()
      s.send(Message.PressedHistoryKey({ action: "redo" }))
        .emitted(AtomNodeViewEvents.RequestedEditorAction({ action: "redo" }))
    })))

  test("story: keystrokes an outside edit made stale give way to the model's text", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ProcessOutlineNodeView, props)
      s.send(Message.DroppedStaleText()).send(Message.DroppedStaleText())
      expect(s.model.adoptRevision).toBe(2)
    })))
})

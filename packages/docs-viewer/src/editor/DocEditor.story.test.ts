import { describe, expect, test } from "bun:test"
import { Component } from "@effect/ui"
import { Story } from "@effect/ui/testing"
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema"
import { Effect, type Scope } from "effect"
import type { DocsClient } from "../client"
import {
  clientNumber,
  DocEditorContentNoDeps,
  DocEditorEvents,
  DocEditorMessage,
  KeepDraftForReload,
  RunEditorSession,
  type DocEditorProps,
} from "./DocEditor"
import { InsertReference } from "./menus/reference-node"

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect))

const doc: DocDocument = {
  schemaVersion: 1,
  id: "story",
  root: "root",
  blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
}
const client: DocsClient = { getDocsTree: async () => ({ tree: [] }) }
const props: DocEditorProps = {
  document: doc,
  projectId: "p1",
  documentPath: null,
  autoSave: false,
  autoSaveDelayMs: null,
  changedBlockIds: null,
  context: {},
  client,
  host: { applyOps: async () => ({ ok: true }) },
  canReload: true,
}
const clean = { dirty: false, saving: false, saveError: null, lockConflict: null, keptDraft: false, editable: true }

describe("DocEditor", () => {
  test("story: the editor reports 'saved' when it starts, then each save-state change once", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(DocEditorContentNoDeps, props)
      s.send(DocEditorMessage.AttachedEditor({ session: "s1" })).emitted(DocEditorEvents.SaveStateChanged({ state: "saved" }))
      s.send(DocEditorMessage.ChangedSaveState({ save: { ...clean, dirty: true } }))
        .emitted(DocEditorEvents.SaveStateChanged({ state: "dirty" }))
      // A new kept draft is no new save state: nothing is reported.
      s.send(DocEditorMessage.ChangedSaveState({ save: { ...clean, dirty: true, keptDraft: true } }))
      expect(s.model.save.keptDraft).toBe(true)
      s.send(DocEditorMessage.ChangedSaveState({ save: { ...clean, dirty: true, saving: true } }))
        .emitted(DocEditorEvents.SaveStateChanged({ state: "saving" }))
      s.send(DocEditorMessage.ChangedSaveState({ save: { ...clean, saveError: { stale: true, message: "stale" } } }))
        .emitted(DocEditorEvents.SaveStateChanged({ state: "error" }))
    })))

  test("story: Save and Cmd/Ctrl+S save through the session; nothing runs before the editor exists", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(DocEditorContentNoDeps, props)
      s.send(DocEditorMessage.ClickedSave())
      expect(s.pending).toHaveLength(0)
      s.send(DocEditorMessage.AttachedEditor({ session: "s1" })).emitted(DocEditorEvents.SaveStateChanged({ state: "saved" }))
      s.send(DocEditorMessage.ClickedSave())
        .expectExact(RunEditorSession.make({ session: "s1", action: "save" }))
        .resolve(RunEditorSession, Component.noop)
      s.send(DocEditorMessage.PressedSaveShortcut())
        .expectExact(RunEditorSession.make({ session: "s1", action: "save" }))
        .resolve(RunEditorSession, Component.noop)
      s.send(DocEditorMessage.BlurredWindow())
        .expectExact(RunEditorSession.make({ session: "s1", action: "flush-on-focus-loss" }))
        .resolve(RunEditorSession, Component.noop)
    })))

  test("story: 'Reload doc' sets the draft aside first, then asks the host to reload", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(DocEditorContentNoDeps, props)
      s.send(DocEditorMessage.AttachedEditor({ session: "s1" })).emitted(DocEditorEvents.SaveStateChanged({ state: "saved" }))
      s.send(DocEditorMessage.ClickedReloadDoc())
        .expectExact(KeepDraftForReload.make({ session: "s1" }))
        .resolve(KeepDraftForReload, DocEditorMessage.CompletedKeepDraftForReload())
        .emitted(DocEditorEvents.RequestedReload())
    })))

  test("story: the picker's keys move within its rows, a new query starts over, and Enter inserts the row", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(DocEditorContentNoDeps, props)
      s.send(DocEditorMessage.AttachedEditor({ session: "s1" })).emitted(DocEditorEvents.SaveStateChanged({ state: "saved" }))
      const menus = (query: string) =>
        DocEditorMessage.ChangedMenus({
          slash: { open: false, from: 0, to: 0, query: "", selectedIndex: 0, subMenuOpenIndex: null, subSelectedIndex: 0 },
          link: { open: false, from: 0, to: 0, href: "" },
          mention: { open: true, from: 3, to: 4 + query.length, query },
        })
      s.send(menus(""))
      s.send(DocEditorMessage.LoadedReferenceEntries({
        client: clientNumber(client),
        projectId: "p1",
        entries: [{ path: "docs/a", label: "A" }, { path: "docs/b", label: "B" }],
        at: 0,
      }))
      s.send(DocEditorMessage.PressedPickerKey({ key: "ArrowDown" }))
      s.send(DocEditorMessage.PressedPickerKey({ key: "ArrowDown" }))
      expect(s.model.picker.selectedIndex).toBe(1)
      s.send(menus("b"))
      expect(s.model.picker.selectedIndex).toBe(0)
      s.send(DocEditorMessage.PressedPickerKey({ key: "Enter" }))
        .expectExact(InsertReference.make({ session: "s1", from: 3, to: 5, ref: { kind: "doc", path: "docs/b" }, label: "B" }))
        .resolve(InsertReference, Component.noop)
    })))
})

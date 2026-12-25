import { describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { WaitBeforeHighlightRelease } from "@codecaine-ai/docs-viewer/use-transient-highlights";
import { Effect, type Scope } from "effect";
import {
  AdoptPageHash,
  ConsumeAiModeHandoff,
  DocPageMessage,
  DocPageNoDeps,
  ListChangesets,
  ListProposals,
  LoadBacklinks,
  LoadBundle,
  ReadLabPanelPreference,
  SaveTitle,
  StoreLabPanelPreference,
  UndoSave,
  WaitBeforeTitleGiveUp,
  WaitBeforeUndoNoticeClear,
  type DocPageProps,
} from "./index";
import { DocPageVisit } from "./page-visit";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const doc = (title: string, text: string): DocDocument => ({
  schemaVersion: 1,
  id: "doc-guide",
  title,
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p1"] },
    p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: text }], children: [] },
  },
});

const props: DocPageProps = { path: "guide", isStatic: false, sidePeekOpen: false, alignment: "left", topbarActionsTarget: null };
const Msg = DocPageMessage;
/** The pending Commands, by the last segment of their names. */
const names = (s: { pending: ReadonlyArray<{ command: { name: string } }> }) =>
  s.pending.map((p) => p.command.name.split("/").pop()!).sort();

/** A page that opened "guide" and loaded it, in edit mode. */
const opened = (visit: DocPageVisit) =>
  Effect.gen(function*() {
    const s = yield* Story.make(DocPageNoDeps, props);
    s.resolve(ReadLabPanelPreference, Msg.CompletedReadLabPanelPreference({ hidden: true }));
    s.subscription('page-visit:"guide"', Msg.OpenedPage({ path: "guide", visit }));
    expect(names(s)).toEqual(["ConsumeAiModeHandoff", "ListChangesets", "ListProposals", "LoadBacklinks", "LoadBundle"]);
    expect(s.model.isLoading).toBe(true);
    s.resolve(ConsumeAiModeHandoff, Msg.CompletedConsumeAiModeHandoff({ handedOff: false }));
    s.resolve(LoadBacklinks, Msg.CompletedLoadBacklinks({ path: "guide", rows: [] }));
    s.resolve(ListProposals, Msg.SucceededListProposals({ path: "guide", proposals: [], hash: "proposals-hash" }));
    s.resolve(ListChangesets, Msg.SucceededListChangesets({ path: "guide", changesets: [] }));
    s.resolve(LoadBundle, Msg.SucceededLoadBundle({
      path: "guide",
      intent: "show",
      submittedTitle: null,
      doc: doc("Guide", "Hello"),
      hash: "h1",
      annotations: { schemaVersion: 1, annotations: [] },
      annotationsHash: null,
    }));
    expect(s.model.isLoading).toBe(false);
    expect(s.model.loadedPath).toBe("guide");
    return s;
  });

describe("DocPage", () => {
  test("story: a refresh over a dirty editor keeps the draft's doc and adopts the hash only for its own title change", () =>
    run(Effect.gen(function*() {
      const visit = new DocPageVisit("guide", () => {});
      const s = yield* opened(visit);
      const loaded = s.model.bundle;
      s.send(Msg.ChangedEditorSaveState({ state: "dirty" }));

      // Another actor's body edit arrives while the editor is dirty: no refresh, only the flash.
      s.subscription("docs-events", Msg.ReceivedDocsEvent({ path: "guide", changedIds: ["p1"] }));
      expect(names(s)).toEqual(["ListChangesets", "ListProposals", "WaitBeforeHighlightRelease"]);
      expect(s.model.highlights).toEqual({ p1: 1 });
      s.resolve(ListProposals, Msg.SucceededListProposals({ path: "guide", proposals: [], hash: "proposals-hash" }));
      s.resolve(ListChangesets, Msg.SucceededListChangesets({ path: "guide", changesets: [] }));
      s.resolve(WaitBeforeHighlightRelease, ["p1"]);
      expect(s.model.highlights).toEqual({});

      // The title the page wrote comes back while the draft is open: the doc stays, the hash is adopted.
      s.send(Msg.SucceededSaveTitle({ path: "guide", title: "Renamed" }));
      expect(names(s)).toEqual(["LoadBundle"]);
      s.resolve(LoadBundle, Msg.SucceededLoadBundle({
        path: "guide",
        intent: "keepDraft",
        submittedTitle: "Renamed",
        doc: doc("Renamed", "Hello"),
        hash: "h2",
        annotations: { schemaVersion: 1, annotations: [] },
        annotationsHash: null,
      }));
      expect(s.model.bundle).toBe(loaded);
      expect(s.model.pendingTitle).toBe("Renamed");
      expect(names(s)).toEqual(["AdoptPageHash"]);
      s.resolve(AdoptPageHash, Component.noop);

      // Once the editor is clean, the title the refresh left out comes in.
      s.send(Msg.ChangedEditorSaveState({ state: "saved" }));
      expect(names(s)).toEqual(["LoadBundle"]);
      expect(s.model.retryingTitle).toBe(true);
      s.resolve(LoadBundle, Msg.SucceededLoadBundle({
        path: "guide",
        intent: "keepDraft",
        submittedTitle: "Renamed",
        doc: doc("Renamed", "Hello"),
        hash: "h2",
        annotations: { schemaVersion: 1, annotations: [] },
        annotationsHash: null,
      }));
      s.resolve(AdoptPageHash, Component.noop);
      expect(s.model.bundle?.doc.title).toBe("Renamed");
      expect(s.model.pendingTitle).toBeNull();
    })));

  test("story: a save the visit reports records the undoable patch, and undo is single-use", () =>
    run(Effect.gen(function*() {
      const visit = new DocPageVisit("guide", () => {});
      const s = yield* opened(visit);
      const saved = doc("Guide", "Hello there");
      s.subscription('page-visit:"guide"', Msg.SavedOps({ path: "guide", doc: saved, hash: "h2", patchId: "patch-1", changedIds: ["p1"] }));
      expect(s.model.bundle).toEqual({ doc: saved, hash: "h2" });
      expect(s.model.lastPatch).toEqual({ patchId: "patch-1", changedIds: ["p1"] });

      s.send(Msg.RequestedUndoLastSave());
      expect(s.model.undoing).toBe(true);
      s.resolve(UndoSave, Msg.SucceededUndoSave({ path: "guide", result: { ok: true }, changedIds: ["p1"] }));
      expect(s.model.lastPatch).toBeNull();
      expect(s.model.undoNotice).toBe("Undo applied.");
      expect(names(s)).toEqual(["LoadBundle", "WaitBeforeHighlightRelease", "WaitBeforeUndoNoticeClear"]);
      s.resolve(WaitBeforeHighlightRelease, ["p1"]);
      s.resolve(WaitBeforeUndoNoticeClear, Msg.CompletedWaitBeforeUndoNoticeClear());
      expect(s.model.undoNotice).toBeNull();

      // Nothing left to undo: a second request does nothing.
      s.send(Msg.RequestedUndoLastSave());
      expect(s.model.undoing).toBe(false);
      s.resolve(LoadBundle, Msg.SucceededLoadBundle({
        path: "guide",
        intent: "refresh",
        submittedTitle: null,
        doc: doc("Guide", "Hello"),
        hash: "h3",
        annotations: { schemaVersion: 1, annotations: [] },
        annotationsHash: null,
      }));
      expect(s.model.bundle?.hash).toBe("h3");
    })));

  test("story: text typed while an undo runs stays when the reverted page arrives", () =>
    run(Effect.gen(function*() {
      const visit = new DocPageVisit("guide", () => {});
      const s = yield* opened(visit);
      const saved = doc("Guide", "Hello there");
      s.subscription('page-visit:"guide"', Msg.SavedOps({ path: "guide", doc: saved, hash: "h2", patchId: "patch-1", changedIds: [] }));
      s.send(Msg.RequestedUndoLastSave());
      s.resolve(UndoSave, Msg.SucceededUndoSave({ path: "guide", result: { ok: true }, changedIds: [] }));
      s.send(Msg.ChangedEditorSaveState({ state: "dirty" }));

      const load = s.pending.find((p) => p.command.name.endsWith("/LoadBundle"))!.command as unknown as { args: { intent: "refresh" } };
      s.resolve(LoadBundle, Msg.SucceededLoadBundle({
        path: "guide",
        intent: load.args.intent,
        submittedTitle: null,
        doc: doc("Guide", "Hello"),
        hash: "h3",
        annotations: { schemaVersion: 1, annotations: [] },
        annotationsHash: null,
      }));
      expect(s.model.bundle).toEqual({ doc: saved, hash: "h2" });
      s.resolve(WaitBeforeUndoNoticeClear, Msg.CompletedWaitBeforeUndoNoticeClear());
    })));

  test("story: the answer of an undo from an earlier visit of the page keeps this visit's own undo", () =>
    run(Effect.gen(function*() {
      const visit = new DocPageVisit("guide", () => {});
      const s = yield* opened(visit);
      s.subscription('page-visit:"guide"', Msg.SavedOps({ path: "guide", doc: doc("Guide", "Hi"), hash: "h2", patchId: "patch-2", changedIds: [] }));
      s.send(Msg.SucceededUndoSave({ path: "guide", result: { ok: true }, changedIds: ["p1"] }));
      expect(s.model.lastPatch).toEqual({ patchId: "patch-2", changedIds: [] });
      expect(s.model.undoNotice).toBeNull();
      const load = s.pending.find((p) => p.command.name.endsWith("/LoadBundle"))!.command as unknown as { args: { intent: "refresh" } };
      expect(load.args.intent as string).toBe("keepDraft");
      s.resolve(LoadBundle, Msg.FailedLoadBundle({ path: "guide", intent: load.args.intent, submittedTitle: null, message: "offline" }));
    })));

  test("story: a refused undo keeps the patch, and an already undone one drops it", () =>
    run(Effect.gen(function*() {
      const visit = new DocPageVisit("guide", () => {});
      const s = yield* opened(visit);
      s.subscription('page-visit:"guide"', Msg.SavedOps({ path: "guide", doc: doc("Guide", "Hi"), hash: "h2", patchId: "patch-1", changedIds: [] }));
      s.send(Msg.RequestedUndoLastSave());
      s.resolve(UndoSave, Msg.SucceededUndoSave({ path: "guide", result: { ok: false, alreadyUndone: false, detail: "Draft in progress" }, changedIds: [] }));
      expect(s.model.lastPatch).toEqual({ patchId: "patch-1", changedIds: [] });
      expect(s.model.undoNotice).toBe("Draft in progress");
      s.resolve(WaitBeforeUndoNoticeClear, Msg.CompletedWaitBeforeUndoNoticeClear());

      s.send(Msg.RequestedUndoLastSave());
      s.resolve(UndoSave, Msg.SucceededUndoSave({ path: "guide", result: { ok: false, alreadyUndone: true, detail: "Already undone." }, changedIds: [] }));
      expect(s.model.lastPatch).toBeNull();
      s.resolve(WaitBeforeUndoNoticeClear, Msg.CompletedWaitBeforeUndoNoticeClear());
    })));

  test("story: an edited title waits for the body save, and gives up when the body save fails", () =>
    run(Effect.gen(function*() {
      const visit = new DocPageVisit("guide", () => {});
      const s = yield* opened(visit);
      s.send(Msg.ChangedEditorSaveState({ state: "dirty" }));
      s.send(Msg.CommittedTitle({ title: "Fresh Coat" }));
      expect(s.model.titleCommit).toBe("Fresh Coat");
      expect(names(s)).toEqual(["WaitBeforeTitleGiveUp"]);
      s.send(Msg.ChangedEditorSaveState({ state: "saving" }));
      s.send(Msg.ChangedEditorSaveState({ state: "saved" }));
      expect(s.model.titleCommit).toBeNull();
      expect(names(s)).toContain("SaveTitle");
      s.resolve(SaveTitle, Msg.FailedSaveTitle({ path: "guide", message: "Title change failed: conflict" }));
      expect(s.model.titleEpoch).toBe(1);
      expect(s.model.paneError).toBe("Title change failed: conflict");
      s.resolve(WaitBeforeTitleGiveUp, Msg.CompletedWaitBeforeTitleGiveUp());

      s.send(Msg.ChangedEditorSaveState({ state: "dirty" }));
      s.send(Msg.CommittedTitle({ title: "Second" }));
      s.send(Msg.ChangedEditorSaveState({ state: "error" }));
      expect(s.model.titleCommit).toBeNull();
      expect(s.model.titleEpoch).toBe(2);
      expect(s.model.paneError).toBe("Title change failed: the page body did not save.");
      s.resolve(WaitBeforeTitleGiveUp, Msg.CompletedWaitBeforeTitleGiveUp());
    })));

  test("story: Escape closes the pinned target first, then leaves AI mode, and the choice is stored", () =>
    run(Effect.gen(function*() {
      const visit = new DocPageVisit("guide", () => {});
      const s = yield* opened(visit);
      s.send(Msg.RequestedLabMode({ mode: "annotate" }));
      s.resolve(StoreLabPanelPreference, Component.noop);
      expect(s.model.labPanelHidden).toBe(false);
      s.send(Msg.RequestedSurfaceSelection({ selection: { kind: "block", blockId: "p1", label: "Paragraph: Hello" } }));
      expect(s.model.selection?.kind).toBe("block");

      s.send(Msg.PressedEscape());
      expect(s.model.selection).toBeNull();
      expect(s.model.labPanelHidden).toBe(false);
      s.send(Msg.PressedEscape());
      expect(s.model.labPanelHidden).toBe(true);
      expect(names(s)).toEqual(["StoreLabPanelPreference"]);
      s.resolve(StoreLabPanelPreference, Component.noop);

      // A target that leaves the doc is dropped.
      s.send(Msg.RequestedLabMode({ mode: "annotate" }));
      s.resolve(StoreLabPanelPreference, Component.noop);
      s.send(Msg.RequestedSurfaceSelection({ selection: { kind: "block", blockId: "gone" } }));
      expect(s.model.selection).toBeNull();
    })));

  test("story: a result for a path the page has left changes nothing", () =>
    run(Effect.gen(function*() {
      const visit = new DocPageVisit("guide", () => {});
      const s = yield* opened(visit);
      const before = s.model;
      s.subscription('page-visit:"guide"', Msg.SavedOps({ path: "elsewhere", doc: doc("X", "Y"), hash: "hx", patchId: "px", changedIds: [] }));
      s.send(Msg.FailedLoadBundle({ path: "elsewhere", intent: "show", submittedTitle: null, message: "gone" }));
      expect(s.model).toBe(before);
    })));
});

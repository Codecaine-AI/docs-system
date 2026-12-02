import { describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import type { DocsAnchor } from "./annotations";
import {
  ClearDocumentSelection,
  DocTargetingLayer,
  DocTargetingLayerEvents,
  DocTargetingLayerMessage,
  WaitBeforeCopiedReset,
  WriteClipboard,
} from "./doc-targeting-layer";
import type { ResolvedDocsTarget } from "./docs-targeting";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const anchor: DocsAnchor = {
  document_path: "docs/a.mdx",
  content_hash: "hash-1",
  block_id: "paragraph:0",
  source_range: { start_offset: 0, end_offset: 12 },
  text_quote: "Target this.",
  target_kind: "block",
};
const target = (): ResolvedDocsTarget => ({ element: document.createElement("p"), anchor, label: "paragraph: Target this." });
const props = { mode: "pinpoint" as const, content: "Target this.", contentHash: "hash-1", documentPath: "docs/a.mdx" };

describe("DocTargetingLayer", () => {
  test("story: a pick opens the toolbar, and Mark for deletion asks for a delete annotation", () =>
    run(Effect.gen(function*() {
      const picked = target();
      const s = yield* Story.make(DocTargetingLayer, props);
      s.send(DocTargetingLayerMessage.HoveredTarget({ target: picked }));
      expect(s.model.hover).toBe(picked);
      s.send(DocTargetingLayerMessage.PickedTarget({ target: picked }))
        .emitted(DocTargetingLayerEvents.ChangedSelection({ anchor }));
      expect([s.model.toolbar, s.model.selected, s.model.hover]).toEqual([picked, picked, null]);
      s.send(DocTargetingLayerMessage.ClickedMarkForDeletion())
        .emitted(DocTargetingLayerEvents.RequestedCreateAnnotation({
          input: { intent: "delete", body: "Delete this selection.", anchor, resolution_target: "agent" },
        }))
        .expectExact(ClearDocumentSelection.make())
        .resolve(ClearDocumentSelection, Component.noop);
      expect([s.model.toolbar, s.model.selected]).toEqual([null, null]);
    })));

  test("story: with reportsTargets a pick goes to the host and opens no toolbar", () =>
    run(Effect.gen(function*() {
      const picked = target();
      const s = yield* Story.make(DocTargetingLayer, { ...props, reportsTargets: true });
      s.send(DocTargetingLayerMessage.PickedTarget({ target: picked }))
        .emitted(
          DocTargetingLayerEvents.ChangedSelection({ anchor }),
          DocTargetingLayerEvents.PickedTarget({ target: picked }),
        );
      expect([s.model.toolbar, s.model.selected]).toEqual([null, picked]);
    })));

  test("story: Copy writes the quote, shows Copied, and the wait puts it back", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(DocTargetingLayer, props);
      s.send(DocTargetingLayerMessage.PickedTarget({ target: target() }))
        .emitted(DocTargetingLayerEvents.ChangedSelection({ anchor }))
        .send(DocTargetingLayerMessage.ClickedCopy())
        .expectExact(WriteClipboard.make({ text: "Target this." }))
        .resolve(WriteClipboard, DocTargetingLayerMessage.SucceededWriteClipboard());
      expect(s.model.copied).toBe(true);
      s.expectExact(WaitBeforeCopiedReset.make())
        .resolve(WaitBeforeCopiedReset, DocTargetingLayerMessage.CompletedWaitBeforeCopiedReset());
      expect(s.model.copied).toBe(false);
    })));

  test("story: add mode opens the canvas popover with a default title, and Enter inserts the trimmed title", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(DocTargetingLayer, { ...props, mode: "add", insertsCanvas: true });
      s.send(DocTargetingLayerMessage.PickedCanvasTarget({ target: target() }))
        .emitted(DocTargetingLayerEvents.ChangedSelection({ anchor }));
      expect(s.model.canvasPopover?.text).toBe("Target this. Diagram");
      s.send(DocTargetingLayerMessage.UpdatedCanvasTitle({ value: "  Flow  " }))
        .send(DocTargetingLayerMessage.PressedCanvasTitleKey({ key: "Enter" }))
        .emitted(DocTargetingLayerEvents.RequestedInsertCanvas({ title: "Flow", anchor }))
        .expectExact(ClearDocumentSelection.make())
        .resolve(ClearDocumentSelection, Component.noop);
      expect(s.model.canvasPopover).toBeNull();
    })));

  test("story: a document switch drops the toolbar, the popovers, the selection and the hover", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(DocTargetingLayer, props);
      s.send(DocTargetingLayerMessage.PickedTarget({ target: target() }))
        .emitted(DocTargetingLayerEvents.ChangedSelection({ anchor }))
        .send(DocTargetingLayerMessage.ClickedAddAnnotation());
      expect(s.model.annotationPopover?.text).toBe("");
      s.send(DocTargetingLayerMessage.SwitchedDocument());
      expect([s.model.toolbar, s.model.annotationPopover, s.model.selected, s.model.hover]).toEqual([null, null, null, null]);
    })));
});

// The canvas embed's logic: its load, the viewer's open and close steps, and
// what it tells its parent. The view is covered by __tests__/canvas-embed.test.ts
// (happy-dom) and the mounts by index.browser.test.ts.
import { describe, expect, test } from "bun:test";
import { Locator, Scene, Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { CanvasViewerEvents } from "@codecaine-ai/canvas";
import {
  CanvasEmbedBoard,
  CanvasEmbedBoardMessage,
  CanvasEmbedBoardNoDeps,
  LazyCanvasViewer,
  LoadCanvas,
  RunCanvasViewer,
  StandaloneCanvasEmbed,
  StandaloneCanvasEmbedEvents,
} from "./index";
import { syntheticInteractiveCanvas } from "./synthetic-canvas";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));
const Msg = CanvasEmbedBoardMessage;

describe("CanvasEmbedBoard", () => {
  test("story: a sidecar loads once, and its document or its error replaces the loading card", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(CanvasEmbedBoardNoDeps, { id: "b", src: "a/flow.canvas.json" });
      expect(s.model.loading).toBe(true);
      expect(s.model.document).toBeNull();
      s.expectExact(LoadCanvas.make({ src: "a/flow.canvas.json" }))
        .resolve(LoadCanvas, Msg.SucceededLoadCanvas({ document: syntheticInteractiveCanvas, studioServer: "http://docs" }));
      expect(s.model).toMatchObject({ loading: false, document: syntheticInteractiveCanvas, studioServer: "http://docs", error: null });

      const failed = yield* Story.make(CanvasEmbedBoardNoDeps, { id: "b", src: "a/bad.canvas.json" });
      failed.expectExact(LoadCanvas.make({ src: "a/bad.canvas.json" }))
        .resolve(LoadCanvas, Msg.FailedLoadCanvas({ reason: "bad schema" }));
      expect(failed.model).toMatchObject({ loading: false, error: "bad schema" });
    })));

  test("story: the synthetic board and a static host's document need no load", () =>
    run(Effect.gen(function*() {
      const synthetic = yield* Story.make(CanvasEmbedBoardNoDeps, { id: "b", canvasId: "synthetic" });
      expect(synthetic.model.document).toBe(syntheticInteractiveCanvas);
      synthetic.expectNone();

      const published = yield* Story.make(CanvasEmbedBoardNoDeps, {
        id: "b",
        initialDocument: syntheticInteractiveCanvas,
        initiallyOpen: true,
      });
      expect(published.model.viewer).toBe("open");
      published.expectNone();
    })));

  test("story: the viewer opens from either control, closes by motion, and reports the close", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(CanvasEmbedBoardNoDeps, { id: "b", canvasId: "synthetic" });
      expect(s.subscriptions).toEqual([]);
      s.send(Msg.ClickedPreview());
      expect(s.model).toMatchObject({ viewer: "open", trigger: "overlay" });
      // Escape is heard on the document only while the viewer is open.
      expect(s.subscriptions).toHaveLength(1);
      s.send(Msg.PressedViewerEscape());
      expect(s.model.viewer).toBe("closing");
      expect(s.subscriptions).toEqual([]);
      s.send(Msg.FinishedViewerClose()).emitted(StandaloneCanvasEmbedEvents.ClosedViewer());
      expect(s.model.viewer).toBe("closed");

      s.send(Msg.ClickedOpenViewer());
      expect(s.model).toMatchObject({ viewer: "open", trigger: "actions" });
      s.send(Msg.ClickedCloseViewer());
      expect(s.model.viewer).toBe("closing");
    })));

  test("story: a clicked canvas object is reported to the parent", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(CanvasEmbedBoardNoDeps, { id: "b", canvasId: "synthetic", selectable: true });
      s.send(Msg.SelectedCanvasObject({ objectId: "user-brief" }))
        .emitted(StandaloneCanvasEmbedEvents.SelectedObject({ objectId: "user-brief" }));
    })));
});

describe("CanvasEmbedBoard view", () => {
  test("scene: the inline and the full-screen canvas viewers report object clicks as SelectedObject", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(CanvasEmbedBoardNoDeps, { id: "b", canvasId: "synthetic", title: "Flow" });
      s.childEmit(LazyCanvasViewer, "inline", CanvasViewerEvents.ObjectSelected({ objectId: "user-brief" }))
        .emitted(StandaloneCanvasEmbedEvents.SelectedObject({ objectId: "user-brief" }))
        .click(Locator.attr("aria-label", "Open Flow in full-screen viewer"))
        .expectMount(RunCanvasViewer({ closing: false, trigger: "overlay", expansionSource: undefined, contentAspect: 1240 / 760 }))
        .childEmit(LazyCanvasViewer, "viewer", CanvasViewerEvents.ObjectSelected({ objectId: "o2" }))
        .emitted(StandaloneCanvasEmbedEvents.SelectedObject({ objectId: "o2" }));
    })));
});

describe("StandaloneCanvasEmbed", () => {
  test("scene: passes the board's events on to its parent", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(StandaloneCanvasEmbed, { id: "b", canvasId: "synthetic" });
      s.childEmit(CanvasEmbedBoard, "board:synthetic", StandaloneCanvasEmbedEvents.SelectedObject({ objectId: "o1" }))
        .emitted(StandaloneCanvasEmbedEvents.SelectedObject({ objectId: "o1" }))
        .childEmit(CanvasEmbedBoard, "board:synthetic", StandaloneCanvasEmbedEvents.ClosedViewer())
        .emitted(StandaloneCanvasEmbedEvents.ClosedViewer());
    })));
});

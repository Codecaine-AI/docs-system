// The image viewer's pan and zoom state, message by message. The browser check
// (image-viewer.browser.test.ts) covers the dialog's motion, scroll lock and focus.
import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { ImageViewerDialog, ImageViewerDialogMessage as Msg } from "./image-viewer";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props = { src: "/a.png", alt: "A", title: "A", returnFocus: "source" as const };

describe("ImageViewerDialog", () => {
  test("story: the view fits the image until the reader zooms, then a resize keeps the zoom and Fit frames it again", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ImageViewerDialog, props);
      s.send(Msg.MeasuredImage({ width: 2000, height: 1000 }))
        .send(Msg.MeasuredViewport({ width: 1000, height: 500 }));
      const fitted = s.model.view.fit;
      expect(fitted).toBeGreaterThan(0);
      expect(fitted).toBeLessThanOrEqual(0.5);
      expect(s.model.view.zoom).toBe(fitted);
      expect(s.model.moved).toBe(false);

      s.send(Msg.ClickedZoomIn());
      expect(s.model.moved).toBe(true);
      expect(s.model.view.zoom).toBeCloseTo(fitted * 1.25);

      s.send(Msg.MeasuredViewport({ width: 500, height: 250 }));
      expect(s.model.view.zoom).toBeCloseTo(fitted * 1.25);

      s.send(Msg.ClickedFit());
      expect(s.model.moved).toBe(false);
      expect(s.model.view.fit).toBeLessThan(fitted);
      expect(s.model.view.zoom).toBe(s.model.view.fit);
    })));

  test("story: zoom out stops at half the fit", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ImageViewerDialog, props);
      s.send(Msg.MeasuredImage({ width: 1000, height: 1000 }))
        .send(Msg.MeasuredViewport({ width: 1000, height: 1000 }));
      for (let i = 0; i < 10; i++) s.send(Msg.ClickedZoomOut());
      expect(s.model.view.zoom).toBeCloseTo(s.model.view.fit * 0.5);
    })));

  test("story: Close runs the closing motion first, and the parent hears Closed when it ends", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(ImageViewerDialog, props);
      s.send(Msg.RequestedClose());
      expect(s.model.closing).toBe(true);
      s.send(Msg.FinishedClose()).emitted({ _tag: "Closed" });
    })));
});

// The HTML panel's viewer states, message by message: inline, capturing (its
// mount records the inline box), open, closing, and back. The messages are
// the ones the block's Mounts and buttons send. html.browser.test.ts and
// __tests__/html-viewer.test.ts cover the mounted panel and its motion.
import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { HtmlBlock } from "./html";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props = { html: "<p>Hello</p>", title: "Greeting" };

describe("HtmlBlock", () => {
  test("story: a static page is never ready; the first slot measure makes Expand available", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(HtmlBlock, props);
      expect(s.model.ready).toBe(false);
      s.send({ _tag: "MeasuredSlot", width: 640, windowHeight: 900, scrollbarWidth: 0 });
      expect(s.model.ready).toBe(true);
      expect(s.model.width).toBe(640);
    })));

  test("story: Expand captures the inline box, opens, closes through the motion and returns inline", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(HtmlBlock, props);
      s.send({ _tag: "MeasuredSlot", width: 640, windowHeight: 900, scrollbarWidth: 0 });
      s.send({ _tag: "ClickedExpand" });
      expect(s.model.viewer).toBe("capturing");
      // A second press while capturing changes nothing.
      s.send({ _tag: "ClickedExpand" });
      expect(s.model.viewer).toBe("capturing");
      s.send({ _tag: "CapturedOrigin", height: 420, scrollTop: 30 });
      expect(s.model.viewer).toBe("open");
      expect(s.model.slotHeight).toBe(420);
      expect(s.model.pendingScroll).toBe(30);

      s.send({ _tag: "ClickedFullSize" });
      expect(s.model.zoom).toBe(1);
      s.send({ _tag: "ClickedFit" });
      expect(s.model.zoom).toBeNull();

      s.send({ _tag: "RequestedClose" });
      expect(s.model.viewer).toBe("closing");
      s.send({ _tag: "FinishedClose" });
      expect(s.model.viewer).toBe("inline");
      expect(s.model.slotHeight).toBeNull();
      // The inline scroll position stays pending until the restore window ends.
      expect(s.model.pendingScroll).toBe(30);
      s.send({ _tag: "EndedRestoreWindow" });
      expect(s.model.pendingScroll).toBeNull();
    })));

  test("story: a new slot width drops the frame size measured for the old one", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(HtmlBlock, props);
      s.send({ _tag: "MeasuredSlot", width: 640, windowHeight: 900, scrollbarWidth: 0 });
      s.send({ _tag: "ReportedFrameSize", width: 640, height: 1200 });
      expect(s.model.measured).toMatchObject({ width: 640, height: 1200 });
      s.send({ _tag: "MeasuredSlot", width: 640, windowHeight: 700, scrollbarWidth: 0 });
      expect(s.model.measured).toMatchObject({ width: 640, height: 1200 });
      s.send({ _tag: "MeasuredSlot", width: 480, windowHeight: 700, scrollbarWidth: 0 });
      expect(s.model.measured).toBeNull();
    })));
});

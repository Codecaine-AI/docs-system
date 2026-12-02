// The sequence embed's logic: its load, the viewer's open, show and close
// steps, the text-metrics version, and what it tells its parent. The view is
// covered by __tests__/sequence-embed.test.ts (happy-dom) and the mounts by
// index.browser.test.ts.
import { describe, expect, test } from "bun:test";
import { Scene, Story } from "@effect/ui/testing";
import { minimal } from "@codecaine-ai/sequence";
import { Effect, type Scope } from "effect";
import {
  LoadSequence,
  SequenceEmbedDiagram,
  SequenceEmbedDiagramMessage,
  SequenceEmbedDiagramNoDeps,
  StandaloneSequenceEmbed,
  StandaloneSequenceEmbedEvents,
} from "./index";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));
const Msg = SequenceEmbedDiagramMessage;

describe("SequenceEmbedDiagram", () => {
  test("story: a sidecar loads once, and its document or its error replaces the loading card", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(SequenceEmbedDiagramNoDeps, { id: "s", src: "a/flow.sequence.json" });
      expect(s.model).toMatchObject({ loading: true, document: null });
      s.expectExact(LoadSequence.make({ src: "a/flow.sequence.json" }))
        .resolve(LoadSequence, Msg.SucceededLoadSequence({ document: minimal }));
      expect(s.model).toMatchObject({ loading: false, document: minimal, error: null });

      const failed = yield* Story.make(SequenceEmbedDiagramNoDeps, { id: "s", src: "a/bad.sequence.json" });
      failed.expectExact(LoadSequence.make({ src: "a/bad.sequence.json" }))
        .resolve(LoadSequence, Msg.FailedLoadSequence({ reason: "missing participants" }));
      expect(failed.model).toMatchObject({ loading: false, error: "missing participants" });
    })));

  test("story: the viewer opens, is shown, closes by motion, and reports the close", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(SequenceEmbedDiagramNoDeps, { id: "s", initialDocument: minimal });
      s.expectNone();
      expect(s.subscriptions).toEqual(["text-metrics"]);
      s.send(Msg.ClickedPreview());
      expect(s.model).toMatchObject({ viewer: "open", shown: false });
      // Escape is heard on the document only while the viewer is open.
      expect(s.subscriptions).toHaveLength(2);
      s.send(Msg.ShowedViewer());
      expect(s.model.shown).toBe(true);
      s.send(Msg.PressedViewerEscape());
      expect(s.model.viewer).toBe("closing");
      s.send(Msg.FinishedViewerClose()).emitted(StandaloneSequenceEmbedEvents.ClosedViewer());
      expect(s.model).toMatchObject({ viewer: "closed", shown: false });

      s.send(Msg.ClickedPreview()).send(Msg.ClickedCloseViewer());
      expect(s.model.viewer).toBe("closing");
    })));

  test("story: a static host's viewer starts open, and a dialog closed some other way reports the close", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(SequenceEmbedDiagramNoDeps, { id: "s", initialDocument: minimal, initiallyOpen: true });
      expect(s.model.viewer).toBe("open");
      s.send(Msg.ClosedDialog()).emitted(StandaloneSequenceEmbedEvents.ClosedViewer());
      expect(s.model.viewer).toBe("closed");
      s.send(Msg.ChangedTextMetrics({ version: 4 }));
      expect(s.model.metricsVersion).toBe(4);
    })));
});

describe("StandaloneSequenceEmbed", () => {
  test("scene: passes the diagram's close on to its parent", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(StandaloneSequenceEmbed, { id: "s", initialDocument: minimal });
      s.childEmit(SequenceEmbedDiagram, "document", StandaloneSequenceEmbedEvents.ClosedViewer())
        .emitted(StandaloneSequenceEmbedEvents.ClosedViewer());
    })));
});

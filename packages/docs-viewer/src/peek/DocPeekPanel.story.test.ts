import { describe, expect, test } from "bun:test";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { SpectreRef } from "@codecaine-ai/docs-model/spectre-ref";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import {
  CheckPeekLoader,
  DocPeekPanelEvents,
  DocPeekPanelMessage,
  DocPeekPanelNoDeps,
  LoadPeek,
} from "./DocPeekPanel";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const ref: SpectreRef = { kind: "doc", path: "guide" };
const doc = (title: string): DocDocument => ({
  schemaVersion: 1,
  id: "guide",
  title,
  root: "root",
  blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } },
});

// Mounts the panel and answers its loader check.
const start = (available: boolean, props: { hostOwnsEscape?: boolean } = {}) =>
  Effect.gen(function* () {
    const s = yield* Story.make(DocPeekPanelNoDeps, { projectId: "docs", ...props });
    s.emitted(DocPeekPanelEvents.Closed());
    s.resolve(CheckPeekLoader, DocPeekPanelMessage.CompletedCheckPeekLoader({ available }));
    return s;
  });

const title = (state: { peek: { open: boolean } }) => {
  const peek = state.peek as { open: true; load: { status: string; document?: DocDocument } };
  return peek.open && peek.load.status === "loaded" ? peek.load.document?.title : null;
};

describe("DocPeekPanel", () => {
  test("story: a second peek wins over a late reply to the first, whatever that reply is", () =>
    run(Effect.gen(function* () {
      const s = yield* start(true);
      s.send(DocPeekPanelMessage.ReceivedPeekRequest({ ref })).emitted(DocPeekPanelEvents.Opened());
      s.send(DocPeekPanelMessage.ReceivedPeekRequest({ ref }));
      // The second load replaces the first.
      expect(s.pending.map((p) => p.command.args)).toEqual([{ ref, requestId: 2, projectId: "docs" }]);
      // Late replies to request 1 that were already queued: an old doc, a failed validation, a missing doc.
      s.send(DocPeekPanelMessage.SucceededLoadPeek({ requestId: 1, document: doc("Old guide") }));
      s.send(DocPeekPanelMessage.FailedLoadPeek({ requestId: 1, reason: "invalid" }));
      s.send(DocPeekPanelMessage.FailedLoadPeek({ requestId: 1, reason: "missing" }));
      expect(s.model.peek).toMatchObject({ open: true, requestId: 2, load: { status: "loading" } });
      s.resolve(LoadPeek, DocPeekPanelMessage.SucceededLoadPeek({ requestId: 2, document: doc("Fresh guide") }));
      expect(title(s.model)).toBe("Fresh guide");
    })));

  test("story: with no loader a peek is full navigation and the panel stays closed", () =>
    run(Effect.gen(function* () {
      const s = yield* start(false);
      s.send(DocPeekPanelMessage.ReceivedPeekRequest({ ref })).emitted(DocPeekPanelEvents.RequestedNavigate({ ref }));
      expect(s.model.peek.open).toBe(false);
      expect(s.pending).toEqual([]);
    })));

  test("story: Escape is listened for only while open, and never when the host owns it", () =>
    run(Effect.gen(function* () {
      const own = yield* start(true);
      const escape = (keys: ReadonlyArray<string>) => keys.some((key) => key.includes('"keydown"'));
      expect(escape(own.subscriptions)).toBe(false);
      own.send(DocPeekPanelMessage.ReceivedPeekRequest({ ref })).emitted(DocPeekPanelEvents.Opened());
      expect(escape(own.subscriptions)).toBe(true);
      own.send(DocPeekPanelMessage.PressedEscape()).emitted(DocPeekPanelEvents.Closed());
      // Closing drops the running load.
      expect(own.pending).toEqual([]);
      expect(own.model.peek.open).toBe(false);

      const hosted = yield* start(true, { hostOwnsEscape: true });
      hosted.send(DocPeekPanelMessage.ReceivedPeekRequest({ ref })).emitted(DocPeekPanelEvents.Opened());
      expect(escape(hosted.subscriptions)).toBe(false);
      hosted.send(DocPeekPanelMessage.ReceivedCloseRequest()).emitted(DocPeekPanelEvents.Closed());
    })));
});

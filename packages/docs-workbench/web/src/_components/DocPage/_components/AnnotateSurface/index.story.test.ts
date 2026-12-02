import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Effect, type Scope } from "effect";
import { AnnotateSurface, AnnotateSurfaceEvents, AnnotateSurfaceMessage, type AnnotateSurfaceProps } from "./index";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const DOC: DocDocument = {
  schemaVersion: 1,
  id: "doc",
  title: "Doc",
  root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["p1"] },
    p1: { id: "p1", type: "paragraph", props: {}, text: [{ insert: "Hello" }], children: [] },
  },
};

const props: AnnotateSurfaceProps = {
  doc: DOC,
  path: "guide",
  stagedBlockIds: new Set(),
  selection: null,
  resolveToken: "h1:0",
  className: "relative",
};

const Msg = AnnotateSurfaceMessage;
const rect = { top: 10, left: 20, width: 300, height: 40 };

describe("AnnotateSurface", () => {
  test("story: the targeting's reports move the rings, and a pick asks the page to pin it", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(AnnotateSurface, props);
      s.send(Msg.HoveredTarget({ hover: { label: "Paragraph: Hello", rect } }));
      expect(s.model.hover).toEqual({ label: "Paragraph: Hello", rect });
      s.send(Msg.MovedDragRing({ rect }));
      expect(s.model.dragRect).toEqual(rect);
      s.send(Msg.MovedDragRing({ rect: null }));
      s.send(Msg.PickedBlock({ blockId: "p1", label: "Paragraph: Hello" }));
      s.emitted(AnnotateSurfaceEvents.RequestedSelection({ selection: { kind: "block", blockId: "p1", label: "Paragraph: Hello" } }));
      s.send(Msg.PickedRange({ blockId: "p1", start: 0, end: 5, quote: "Hello" }));
      s.emitted(AnnotateSurfaceEvents.RequestedSelection({ selection: { kind: "text-range", blockId: "p1", start: 0, end: 5, quote: "Hello" } }));
      s.send(Msg.MovedSelectedRing({ rect }));
      expect(s.model.selectedRect).toEqual(rect);
    })));

  test("story: Escape asks to clear the pinned target only while one is pinned", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(AnnotateSurface, props);
      s.send(Msg.PressedEscape());
      s.props({ ...props, selection: { kind: "block", blockId: "p1" } });
      s.send(Msg.PressedEscape());
      s.emitted(AnnotateSurfaceEvents.RequestedClearSelection());
    })));
});

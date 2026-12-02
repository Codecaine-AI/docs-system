import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { HEADER_ROW } from "./geometry";
import { TableGrid, TableGridEvents } from "./TableGrid";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props = { data: { columns: ["A", "B"], rows: [["x", "y"]] }, editable: true };

describe("TableGrid", () => {
  test("story: a cell commit is the header's or the body cell's event", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(TableGrid, props);
      s.send({ _tag: "CommittedCell", row: HEADER_ROW, col: 1, value: "B2" })
        .emitted(TableGridEvents.CommittedHeader({ col: 1, value: "B2" }));
      s.send({ _tag: "CommittedCell", row: 0, col: 0, value: "x2" })
        .emitted(TableGridEvents.CommittedCell({ row: 0, col: 0, value: "x2" }));
    })));

  test("story: hover, focus and the history keys pass to the node view", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(TableGrid, props);
      s.send({ _tag: "HoveredCell", row: 0, col: 1 }).emitted(TableGridEvents.HoveredCell({ row: 0, col: 1 }));
      s.send({ _tag: "LeftFrame" }).emitted(TableGridEvents.LeftGrid());
      s.send({ _tag: "FocusedCell", row: HEADER_ROW, col: 0 })
        .emitted(TableGridEvents.FocusedCell({ row: HEADER_ROW, col: 0 }));
      s.send({ _tag: "BlurredCell" }).emitted(TableGridEvents.BlurredCell());
      s.send({ _tag: "PressedUndo" }).emitted(TableGridEvents.RequestedUndo());
      s.send({ _tag: "PressedRedo" }).emitted(TableGridEvents.RequestedRedo());
    })));

  test("story: a live editor's emptiness is kept until the editor is released", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(TableGrid, props);
      s.send({ _tag: "ChangedLiveEmpty", row: HEADER_ROW, col: 0, empty: false });
      expect(s.model.live).toEqual({ "-1:0": false });
      s.send({ _tag: "ChangedLiveEmpty", row: HEADER_ROW, col: 0, empty: true });
      expect(s.model.live).toEqual({ "-1:0": true });
      s.send({ _tag: "ChangedLiveEmpty", row: HEADER_ROW, col: 0, empty: null });
      expect(s.model.live).toEqual({});
    })));
});

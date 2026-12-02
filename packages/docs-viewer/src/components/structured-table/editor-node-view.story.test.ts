import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { AtomNodeViewEvents } from "../../editor/views/atom-node-view";
import { StructuredTableNodeView, StructuredTableNodeViewMessage as Message, WaitBeforeHandlesFade } from "./editor-node-view";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const blockProps = { title: "Rollout", columns: ["A", "B"], rows: [["x", "y"], ["z", "w"]] };
const attrs = { blockId: "tbl-1", blockProps, blockText: null };
const props = { attrs, node: "docStructuredTable", view: 1, editable: true, context: {} };
const write = (columns: ReadonlyArray<unknown>, rows: ReadonlyArray<ReadonlyArray<unknown>>) =>
  AtomNodeViewEvents.RequestedAttrs({ attrs: { ...attrs, blockProps: { ...blockProps, columns, rows } } });
const focus = AtomNodeViewEvents.RequestedEditorAction({ action: "focus" });

describe("StructuredTableNodeView", () => {
  test("story: a cell edit writes all the attrs, and the next edit builds on it before the attrs come back", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(StructuredTableNodeView, props);
      s.send(Message.CommittedGridCell({ row: 0, col: 1, value: "y2" }))
        .emitted(write(["A", "B"], [["x", "y2"], ["z", "w"]]));
      s.send(Message.CommittedGridHeader({ col: 0, value: "A2" }))
        .emitted(write(["A2", "B"], [["x", "y2"], ["z", "w"]]));
    })));

  test("story: a menu action applies the flushed cell edit first, then commits once and hands focus back", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(StructuredTableNodeView, props);
      s.send(Message.ClickedHandle({ axis: "row", index: 0 }));
      expect(s.model.menu).toEqual({ kind: "row", index: 0 });
      expect(s.model.selection).toEqual({ anchor: { row: 0, col: 0 }, head: { row: 0, col: 1 } });
      // Item 3 of a row menu is "Move down".
      s.send(Message.PickedMenuItem({ index: 3, flushed: { row: 0, col: 0, value: "typed" } }))
        .emitted(write(["A", "B"], [["typed", "y"], ["z", "w"]]), write(["A", "B"], [["z", "w"], ["typed", "y"]]), focus);
      expect(s.model.menu).toBeNull();
      expect(s.model.selection).toBeNull();
    })));

  test("story: an undo after a commit landed wins over the local data", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(StructuredTableNodeView, props);
      s.send(Message.CommittedGridCell({ row: 0, col: 0, value: "x2" }))
        .emitted(write(["A", "B"], [["x2", "y"], ["z", "w"]]));
      expect(s.model.local).not.toBeNull();
      // The attrs moved on (the commit landed), so the local data ends.
      s.props({ ...props, attrs: { ...attrs, blockProps: { ...blockProps } } });
      s.send(Message.ChangedBlockProps());
      expect(s.model.local).toBeNull();
    })));

  test("story: the handles linger after the pointer leaves the grid, unless a handle holds them", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(StructuredTableNodeView, props);
      s.send(Message.HoveredGridCell({ row: 0, col: 1 }));
      expect(s.model.lingerHover).toEqual({ hoverRow: 0, hoverCol: 1 });
      s.send(Message.LeftGrid());
      expect(s.model.hover).toEqual({ hoverRow: null, hoverCol: null });
      expect(s.model.lingerHover).toEqual({ hoverRow: 0, hoverCol: 1 });
      const token = s.model.lingerToken;
      s.send(Message.EnteredHandle());
      s.resolve(WaitBeforeHandlesFade, Message.CompletedWaitBeforeHandlesFade({ token }));
      expect(s.model.lingerHover).toEqual({ hoverRow: 0, hoverCol: 1 });
      s.send(Message.LeftHandle());
      s.resolve(WaitBeforeHandlesFade, Message.CompletedWaitBeforeHandlesFade({ token: s.model.lingerToken }));
      expect(s.model.lingerHover).toEqual({ hoverRow: null, hoverCol: null });
    })));
});

import { describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { InteractionSurfaceBlock, InteractionSurfaceBlockMessage, WriteDescriptionsSwitch } from "./InteractionSurfaceDocsBlock";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props = {
  id: "surface",
  operations: [{ name: "table.put", params: [{ name: "cell", type: "string", description: "The target cell." }] }],
};

describe("InteractionSurfaceBlock", () => {
  test("story: static until the Descriptions switch Subscription reports, then live with the switch's value", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(InteractionSurfaceBlock, props);
      expect(s.model).toEqual({ live: false, showAll: false, openRows: [], openFolds: [] });
      s.subscription("DescriptionsSwitch", InteractionSurfaceBlockMessage.ChangedDescriptionsSwitch({ on: false }));
      expect(s.model.live).toBe(true);
    })));

  test("story: rows open per ledger, so a params row and a returns row of one path stay apart", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(InteractionSurfaceBlock, props);
      s.send(InteractionSurfaceBlockMessage.ClickedFieldRow({ ledger: "table.put:params", path: "cell" }));
      s.send(InteractionSurfaceBlockMessage.ClickedFieldRow({ ledger: "table.put:returns", path: "cell" }));
      expect(s.model.openRows).toEqual(["table.put:params\ncell", "table.put:returns\ncell"]);
      s.send(InteractionSurfaceBlockMessage.ClickedFieldRow({ ledger: "table.put:params", path: "cell" }));
      expect(s.model.openRows).toEqual(["table.put:returns\ncell"]);
      // The switch holds every row open: a row click changes nothing.
      s.send(InteractionSurfaceBlockMessage.ChangedDescriptionsSwitch({ on: true }));
      s.send(InteractionSurfaceBlockMessage.ClickedFieldRow({ ledger: "table.put:params", path: "cell" }));
      expect(s.model.openRows).toEqual(["table.put:returns\ncell"]);
    })));

  test("story: folds open per operation", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(InteractionSurfaceBlock, props);
      s.send(InteractionSurfaceBlockMessage.ClickedFold({ operation: "table.put", fold: 2 }));
      expect(s.model.openFolds).toEqual(["table.put\n2"]);
      s.send(InteractionSurfaceBlockMessage.ClickedFold({ operation: "table.put", fold: 2 }));
      expect(s.model.openFolds).toEqual([]);
    })));

  test("story: the switch button writes the page-wide switch, flipped", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(InteractionSurfaceBlock, props);
      s.send(InteractionSurfaceBlockMessage.ChangedDescriptionsSwitch({ on: true }));
      s.send(InteractionSurfaceBlockMessage.ClickedDescriptionsSwitch())
        .expectExact(WriteDescriptionsSwitch.make({ on: false }))
        .resolve(WriteDescriptionsSwitch, Component.noop);
    })));
});

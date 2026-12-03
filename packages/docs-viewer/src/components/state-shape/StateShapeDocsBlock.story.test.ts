import { describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { StateShapeBlock, StateShapeBlockMessage } from "./StateShapeDocsBlock";
import { ToggleDescriptionsSwitch } from "./field-ledger";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props = {
  id: "shape",
  name: "Shape",
  fields: [{ name: "kind", type: "string", description: "What it is." }, { name: "id", type: "string" }],
};

describe("StateShapeBlock", () => {
  test("story: static until the Descriptions switch Subscription reports, then live with the switch's value", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(StateShapeBlock, props);
      expect(s.model).toEqual({ live: false, showAll: false, openRows: [], openFolds: [] });
      s.subscription("DescriptionsSwitch", StateShapeBlockMessage.ChangedDescriptionsSwitch({ on: true }));
      expect(s.model.live).toBe(true);
      expect(s.model.showAll).toBe(true);
    })));

  test("story: a row click toggles the row, and does nothing while the switch holds every row open", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(StateShapeBlock, props);
      s.send(StateShapeBlockMessage.ChangedDescriptionsSwitch({ on: false }));
      s.send(StateShapeBlockMessage.ClickedFieldRow({ path: "kind" }));
      expect(s.model.openRows).toEqual(["kind"]);
      s.send(StateShapeBlockMessage.ClickedFieldRow({ path: "kind" }));
      expect(s.model.openRows).toEqual([]);
      s.send(StateShapeBlockMessage.ChangedDescriptionsSwitch({ on: true }));
      s.send(StateShapeBlockMessage.ClickedFieldRow({ path: "kind" }));
      expect(s.model.openRows).toEqual([]);
    })));

  test("story: a fold control opens its fold, and a second click closes it", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(StateShapeBlock, props);
      s.send(StateShapeBlockMessage.ClickedFold({ fold: 3 }));
      expect(s.model.openFolds).toEqual([3]);
      s.send(StateShapeBlockMessage.ClickedFold({ fold: 3 }));
      expect(s.model.openFolds).toEqual([]);
    })));

  test("story: the switch button toggles the page-wide switch", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(StateShapeBlock, props);
      s.send(StateShapeBlockMessage.ChangedDescriptionsSwitch({ on: false }));
      s.send(StateShapeBlockMessage.ClickedDescriptionsSwitch())
        .expectExact(ToggleDescriptionsSwitch.make({}))
        .resolve(ToggleDescriptionsSwitch, Component.noop);
    })));
});

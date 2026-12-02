import { describe, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { Plannotator, PlannotatorEvents, PlannotatorMessage, type PlannotatorProps } from "./Plannotator";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props: PlannotatorProps = {
  annotations: [],
  document: null,
  selection: null,
  onAddAnnotation: async () => {},
  onResolveAnnotation: async () => {},
};

describe("Plannotator", () => {
  test("story: the panel's clear and focus requests go to the host as events", () =>
    run(Effect.gen(function*() {
      // A target compares by identity.
      const target = { kind: "block" as const, blockId: "p1" };
      const s = yield* Story.make(Plannotator, props);
      s.send(PlannotatorMessage.RequestedClearSelection())
        .emitted(PlannotatorEvents.RequestedClearSelection())
        .send(PlannotatorMessage.RequestedFocusTarget({ target }))
        .emitted(PlannotatorEvents.RequestedFocusTarget({ target }));
    })));
});

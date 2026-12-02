import { describe, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import type { DocAnnotation } from "@codecaine-ai/docs-model/annotations-schema";
import { Effect, type Scope } from "effect";
import { Plannotator, PlannotatorEvents, PlannotatorMessage, type PlannotatorProps } from "./Plannotator";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const annotation: DocAnnotation = {
  id: "c1",
  target: { kind: "block", blockId: "p1" },
  body: "Please clarify this.",
  intent: "note",
  author: "ford",
  status: "open",
  createdAt: "2026-07-01T00:00:00.000Z",
};

const props: PlannotatorProps = {
  annotations: [annotation],
  document: null,
  selection: null,
  focusesTargets: true,
  onAddAnnotation: async () => {},
  onResolveAnnotation: async () => {},
};

describe("Plannotator", () => {
  test("story: the panel's clear request, and its focus request as the annotation's target, go to the host", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(Plannotator, props);
      s.send(PlannotatorMessage.RequestedClearSelection())
        .emitted(PlannotatorEvents.RequestedClearSelection())
        .send(PlannotatorMessage.RequestedFocusAnnotation({ annotationId: "c1" }))
        .emitted(PlannotatorEvents.RequestedFocusTarget({ target: annotation.target }));
    })));
});

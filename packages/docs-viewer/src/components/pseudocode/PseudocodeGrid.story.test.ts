import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { PseudocodeGrid, PseudocodeGridMessage } from "./PseudocodeGrid";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

describe("PseudocodeGrid", () => {
  test("story: the comments start beside their lines and follow what the measure reports", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(PseudocodeGrid, { html: "", diff: false });
      expect(s.model.notesBelow).toBe(false);
      s.send(PseudocodeGridMessage.MeasuredNotesBelow({ below: true }));
      expect(s.model.notesBelow).toBe(true);
      s.send(PseudocodeGridMessage.MeasuredNotesBelow({ below: false }));
      expect(s.model.notesBelow).toBe(false);
    })));
});

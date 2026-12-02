import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { AnnotatedCodeBlock, AnnotatedCodeBlockMessage } from "./CodeAnnotations";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props = (code: string) => ({ id: "c", language: "ts", code, annotations: [{ lines: "1", note: "n" }] });

describe("AnnotatedCodeBlock", () => {
  test("story: before layout, a listing of at most 60 columns keeps its notes beside it, and a wider one puts them inline", () =>
    run(Effect.gen(function*() {
      const narrow = yield* Story.make(AnnotatedCodeBlock, props("const a = 1;"));
      expect(narrow.model.placement).toBe("beside");
      const wide = yield* Story.make(AnnotatedCodeBlock, props(`const s = "${"x".repeat(60)}";`));
      expect(wide.model.placement).toBe("inline");
    })));

  test("story: the measured placement replaces the guess", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(AnnotatedCodeBlock, props("const a = 1;"));
      s.send(AnnotatedCodeBlockMessage.MeasuredNotePlacement({ placement: "inline" }));
      expect(s.model.placement).toBe("inline");
      s.send(AnnotatedCodeBlockMessage.MeasuredNotePlacement({ placement: "beside" }));
      expect(s.model.placement).toBe("beside");
    })));
});

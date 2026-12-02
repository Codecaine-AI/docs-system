import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { CodeCopyButton, CodeCopyButtonMessage, WaitBeforeReset, WriteClipboard } from "./CodeCopyButton";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

describe("CodeCopyButton", () => {
  test("story: a click writes the text, a write shows Copied, and the wait puts it back", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(CodeCopyButton, { text: "const a = 1;" });
      s.send(CodeCopyButtonMessage.ClickedCopy())
        .expectExact(WriteClipboard.make({ text: "const a = 1;" }))
        .resolve(WriteClipboard, CodeCopyButtonMessage.SucceededWriteClipboard());
      expect(s.model.copied).toBe(true);
      s.expectExact(WaitBeforeReset.make()).resolve(WaitBeforeReset, CodeCopyButtonMessage.CompletedWaitBeforeReset());
      expect(s.model.copied).toBe(false);
    })));
});

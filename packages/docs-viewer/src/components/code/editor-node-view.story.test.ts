import { describe, expect, test } from "bun:test";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { CodeBlockNodeView, CodeBlockNodeViewEvents, CodeBlockNodeViewMessage } from "./editor-node-view";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const attrs = { blockId: "code-1", blockProps: null, language: "ts" };
const props = { attrs, node: "docCodeBlock", view: 1, editable: true, context: {} };

describe("CodeBlockNodeView", () => {
  test("story: a picked language writes all the attrs, and auto clears the language", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(CodeBlockNodeView, props);
      s.send(CodeBlockNodeViewMessage.PickedLanguage({ value: "rust" }))
        .emitted(CodeBlockNodeViewEvents.RequestedAttrs({ attrs: { ...attrs, language: "rust" } }));
      s.send(CodeBlockNodeViewMessage.PickedLanguage({ value: "" }))
        .emitted(CodeBlockNodeViewEvents.RequestedAttrs({ attrs: { ...attrs, language: null } }));
    })));

  test("story: a note click toggles the active pair, a hover lights one, and the node's text follows the editor", () =>
    run(Effect.gen(function*() {
      const s = yield* Story.make(CodeBlockNodeView, props);
      s.send(CodeBlockNodeViewMessage.ClickedNote({ index: 1 }));
      expect(s.model.activeIndex).toBe(1);
      s.send(CodeBlockNodeViewMessage.ClickedNote({ index: 1 }));
      expect(s.model.activeIndex).toBeNull();
      s.send(CodeBlockNodeViewMessage.EnteredNote({ index: 0 }));
      expect(s.model.hoverIndex).toBe(0);
      s.send(CodeBlockNodeViewMessage.LeftNote());
      expect(s.model.hoverIndex).toBeNull();
      s.send(CodeBlockNodeViewMessage.ChangedNodeText({ text: "a\nb" }));
      expect(s.model.text).toBe("a\nb");
    })));
});

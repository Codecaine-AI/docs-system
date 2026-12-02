// The HTML block's editor node view: tiptap's wrapper with the wide atom
// attributes, around the read surface's HTML panel. html-editor-node-view.browser.test.ts
// covers the panel inside a live editor.
import { describe, expect, test } from "bun:test";
import { Locator, Scene } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { HtmlEditorNodeView } from "./html-editor-node-view";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props = (blockProps: Record<string, unknown> | null) => ({
  attrs: { blockId: "h1", blockProps, blockText: null },
  node: "docHtml",
  view: 1,
  editable: true,
  context: {},
});

describe("HtmlEditorNodeView", () => {
  test("scene: the wrapper is a wide, non-editable atom", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(HtmlEditorNodeView, props({ html: "<p>Hi</p>", title: "Hi" }));
      s.expect(Locator.attr("data-doc-node", "docHtml"))
        .toHaveAttribute("contenteditable", "false")
        .expect(Locator.attr("data-doc-node", "docHtml")).toHaveAttribute("data-doc-block-type", "html")
        .expect(Locator.attr("data-doc-node", "docHtml")).toHaveAttribute("data-doc-lane", "wide");
    })));

  test("scene: the panel gets the block's props, with a default title for a block that has none", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(HtmlEditorNodeView, props({ html: "<p>Hi</p>", height: 300, allowScripts: true }));
      // The wrapper's one child is the HtmlBlock component, a leaf of the scene: its props are what it gets.
      expect(s.root.children?.map((child) => child.props)).toEqual([
        { html: "<p>Hi</p>", title: "HTML content", height: 300, allowScripts: true },
      ]);
    })));
});

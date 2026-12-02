// The callout's editor node view: the read surface's card, whose head is
// non-editable furniture and whose body holds the node's contentDOM.
// callout-editor-node-view.browser.test.ts covers typing in a live editor.
import { describe, expect, test } from "bun:test";
import type { Mount } from "@effect/ui";
import { Locator, Scene } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { CalloutEditorNodeView } from "./callout-editor-node-view";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

/** The Mount an element of the scene's view carries, if any. */
const mountOn = (node: Locator.Node) => (node as Locator.Node & { readonly mount?: Mount.Any }).mount;

const props = (blockProps: Record<string, unknown> | null) => ({
  attrs: { blockId: "c1", blockProps, blockText: null },
  node: "docCallout",
  view: 1,
  editable: true,
  context: {},
});

describe("CalloutEditorNodeView", () => {
  test("scene: the wrapper names the callout block, the card takes its tone and title, and the body holds the contentDOM", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(CalloutEditorNodeView, props({ tone: "warning", title: "Heads up" }));
      s.expect(Locator.attr("data-doc-type", "callout")).toHaveAttribute("data-block-id", "c1")
        .expect(Locator.attr("data-callout-tone", "warning")).toExist()
        .expect(Locator.attr("data-callout-title", "true")).toHaveText("Heads up");
      // NodeViewContent: the one element that places the editor's contentDOM, outside the non-editable head.
      const places = Locator.elements(s.root).filter((node) => mountOn(node) !== undefined);
      expect(places).toHaveLength(1);
      const place = places[0]!;
      expect(Locator.all(s.get(Locator.attr("data-callout-head", "true")), Locator.tag(place.tag ?? "div"))).not.toContain(place);
      s.expectMount(mountOn(place)!);
    })));

  test("scene: a callout with no tone draws as info", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(CalloutEditorNodeView, props(null));
      s.expect(Locator.attr("data-callout-tone", "info")).toExist()
        .expect(Locator.attr("data-callout-titled", "false")).toExist();
      const place = Locator.elements(s.root).find((node) => mountOn(node) !== undefined)!;
      s.expectMount(mountOn(place)!);
    })));
});

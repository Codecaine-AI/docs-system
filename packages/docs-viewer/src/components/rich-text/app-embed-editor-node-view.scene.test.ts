// The app embed's editor node view: tiptap's wrapper with the wide atom
// attributes, around the read surface's panel, which takes the host's app
// resolver from the node-view context. __tests__/app-embed-block.test.ts
// covers the mounted panel in the editor.
import { describe, expect, test } from "bun:test";
import { Locator, Scene } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import type { AppEmbedHost } from "./app-embed-host";
import { AppEmbedEditorNodeView } from "./app-embed-editor-node-view";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const host: AppEmbedHost = { resolve: (ref) => ({ src: `https://apps.test/${ref.app}/` }) };
const props = {
  attrs: { blockId: "app", blockProps: { app: "graph", view: "map", title: "Map", height: 600 }, blockText: null },
  node: "docAppEmbed",
  view: 1,
  editable: true,
  context: { appEmbeds: host },
};

describe("AppEmbedEditorNodeView", () => {
  test("scene: the wrapper is a wide, non-editable atom around one panel with the block's props and the host's resolver", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(AppEmbedEditorNodeView, props);
      const wrapper = Locator.attr("data-doc-node", "docAppEmbed");
      s.expect(wrapper).toHaveAttribute("contenteditable", "false")
        .expect(wrapper).toHaveAttribute("data-doc-block-type", "app-embed")
        .expect(wrapper).toHaveAttribute("data-doc-lane", "wide");
      // The panel is a component: a leaf of the scene, seen by its props.
      const [panel, ...rest] = s.root.children ?? [];
      expect(rest).toEqual([]);
      expect(panel?.props).toMatchObject({ id: "app", title: "Map", height: 600, host, reference: { app: "graph", view: "map" } });
    })));
});

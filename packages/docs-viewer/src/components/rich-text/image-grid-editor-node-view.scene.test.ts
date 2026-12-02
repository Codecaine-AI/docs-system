// The image grid's authoring controls through their view: each control writes
// the node's blockProps in one RequestedAttrs. __tests__/image-grid-editor.test.ts
// covers the labels, the order and the read-only preview; the browser check covers the editor.
import { describe, expect, test } from "bun:test";
import { Locator, Scene } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { AtomNodeViewEvents } from "../../editor/views/atom-node-view";
import { ImageGridEditorNodeView } from "./image-grid-editor-node-view";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const images = [
  { src: "./assets/images/a.png", alt: "A" },
  { src: "./assets/images/b.png", alt: "B" },
];
const attrs = { blockId: "grid", blockProps: { images, columns: 2 }, blockText: null };
const props = { attrs, node: "docImageGrid", view: 1, editable: true, context: {} };
const wrote = (blockProps: Record<string, unknown>) =>
  AtomNodeViewEvents.RequestedAttrs({ attrs: { ...attrs, blockProps: { ...attrs.blockProps, ...blockProps } } });

const newPath = Locator.attr("placeholder", "./assets/images/example.png");
const addButton = Locator.text("Add image", { exact: true });

describe("ImageGridEditorNodeView", () => {
  test("scene: Remove writes the grid without that image", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(ImageGridEditorNodeView, props);
      s.click(Locator.attr("aria-label", "Remove image 1"))
        .emitted(wrote({ images: [images[1]] }));
    })));

  test("scene: Add image waits for a path, then appends it trimmed and clears the field", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(ImageGridEditorNodeView, props);
      s.expect(addButton).toHaveAttribute("disabled");
      s.fire(newPath, "input", { value: "  ./assets/images/c.png " })
        .expect(addButton).toHaveAttribute("disabled", false);
      s.click(addButton)
        .emitted(wrote({ images: [...images, { src: "./assets/images/c.png", alt: "" }] }))
        .expect(addButton).toHaveAttribute("disabled");
      expect(s.get(newPath).props?.["value"]).toBe("");
    })));
});

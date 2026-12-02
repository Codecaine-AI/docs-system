// The video panel through its view: a known provider's card turns into its
// player on a plain click, and the player keeps to the url it was given.
// __tests__/VideoDocsBlock.test.ts covers the mounted card, the player's
// attributes and the local `<video>`; the browser check covers its focus.
import { describe, test } from "bun:test";
import { Locator, Scene } from "@effect/ui/testing";
import type { Mount } from "@effect/ui";
import { Effect, type Scope } from "effect";
import { VideoBlock } from "./VideoDocsBlock";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const card = Locator.attr("data-video-link-card", "true");
const player = Locator.tag("iframe");
/** The Mount an element of the scene's view carries: the player's focus Mount. */
const mountOn = (node: Locator.Node) => (node as Locator.Node & { readonly mount: Mount.Any }).mount;

describe("VideoBlock", () => {
  test("scene: Watch on a Vimeo card plays the Vimeo player, titled by its url when the block has no title", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(VideoBlock, { id: "v1", url: "https://vimeo.com/76979871" });
      s.expect(card).toHaveAttribute("data-video-provider", "vimeo")
        .expect(player).toBeAbsent();
      s.click(card)
        .expect(card).toBeAbsent()
        .expect(player).toHaveAttribute("src", "https://player.vimeo.com/video/76979871")
        .expect(player).toHaveAttribute("title", "Video: https://vimeo.com/76979871");
      s.mounted(mountOn(s.get(player)));
    })));

  test("scene: a playing block whose url becomes unknown shows the plain link card again", () =>
    run(Effect.gen(function*() {
      const s = yield* Scene.make(VideoBlock, { id: "v1", url: "https://youtu.be/dQw4w9WgXcQ" });
      s.click(card).expect(player).toExist();
      s.mounted(mountOn(s.get(player)));
      s.props({ id: "v1", url: "https://example.com/talks/demo.mp4" })
        .expect(player).toBeAbsent()
        .expect(card).toHaveAttribute("href", "https://example.com/talks/demo.mp4");
    })));
});

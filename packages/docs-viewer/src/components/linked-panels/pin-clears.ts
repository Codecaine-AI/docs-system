import { Effect, Queue, Stream } from "effect";

/** What clears a LinkGroup pin: Escape anywhere, or a press outside every linked target. */
export type PinClear = "escape" | "outside";

/**
 * The window's presses that clear a pin, for as long as the Stream runs. A
 * press on an element with `data-link-key` is not one: that target's own
 * click toggles the pin.
 */
export const pinClears: Stream.Stream<PinClear> = Stream.callback<PinClear>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Escape") Queue.offerUnsafe(queue, "escape");
      };
      const onPointerDown = (event: PointerEvent) => {
        if (event.target instanceof Element && event.target.closest("[data-link-key]")) return;
        Queue.offerUnsafe(queue, "outside");
      };
      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("pointerdown", onPointerDown);
      return { onKeyDown, onPointerDown };
    }),
    ({ onKeyDown, onPointerDown }) =>
      Effect.sync(() => {
        window.removeEventListener("keydown", onKeyDown);
        window.removeEventListener("pointerdown", onPointerDown);
      }),
  )
);

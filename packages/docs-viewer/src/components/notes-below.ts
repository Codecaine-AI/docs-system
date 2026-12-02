import { Mount } from "@effect/ui";
import { Effect, Queue, Schema, Stream } from "effect";

/** Says whether the side-by-side layout of `el` does not fit: the rows overflow, or a note wraps. */
export type NotesCrowded = (el: HTMLElement) => boolean;

const NotesCrowded = Schema.declare((value: unknown): value is NotesCrowded => typeof value === "function");

/**
 * Whether a block's side notes sit under their rows. The component keeps
 * `below` in its Model, false at first, and issues this mount on the element
 * that holds the rows:
 *
 *   h.div.onMount(MeasureNotesBelow({ below: model.notesBelow, crowded }).pipe(
 *     Mount.map((below) => Message.MeasuredNotesBelow({ below }))))
 *
 * The mount reports `true` once `crowded` says the side-by-side layout does
 * not fit. A width change reports `false` first, so the next check measures
 * from the side-by-side layout again. Call-stack and component-tree rows
 * (OutlineRows) and pseudocode comments use it. `crowded` must be a stable
 * function, declared at module level.
 */
export const MeasureNotesBelow = Mount.makeStream(
  "MeasureNotesBelow",
  { args: { below: Schema.Boolean, crowded: NotesCrowded } },
  (el: HTMLElement, args, changes) => {
    const latest = { below: args.below, crowded: args.crowded, width: Math.round(el.clientWidth) };
    // Each render with `below` false is a side-by-side layout to check.
    const checks = changes.pipe(
      Stream.tap((next) => Effect.sync(() => Object.assign(latest, next))),
      Stream.filter((next) => !next.below && next.crowded(el)),
      Stream.map(() => true),
    );
    const resizes = Stream.callback<boolean>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          if (typeof ResizeObserver === "undefined") return undefined;
          const observer = new ResizeObserver(() => {
            const width = Math.round(el.clientWidth);
            if (width === latest.width) return;
            latest.width = width;
            // Below: go back to side by side, and the next render is checked. Side by side: check now.
            if (latest.below) Queue.offerUnsafe(queue, false);
            else if (latest.crowded(el)) Queue.offerUnsafe(queue, true);
          });
          observer.observe(el);
          return observer;
        }),
        (observer) => Effect.sync(() => observer?.disconnect()),
      )
    );
    return Stream.merge(checks, resizes);
  },
);

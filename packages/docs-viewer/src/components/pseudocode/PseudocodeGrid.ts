import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { MarkupNodes } from "../code/markup-nodes";

/**
 * Keeps the grid's comments readable. It reports `true` once the rows are
 * wider than the panel (every comment then moves under its line, as
 * MeasureNotesBelow does for OutlineRows), and `false` after a width change
 * while they sit below, so the next render measures side by side again.
 *
 * Per row, a comment that would wrap beside its line moves under that line
 * (data-note-below on the row), and every other comment stays in the aligned
 * column. A move can narrow the code column and give the column room, so
 * placement runs until no comment moves, at most once per row. It places the
 * comments after each render, after a width change and when a web font loads,
 * since a font changes how wide each line is.
 */
const PlacePseudoComments = Mount.makeStream(
  "PlacePseudoComments",
  { args: { below: Schema.Boolean, html: Schema.String } },
  (grid: HTMLDivElement, args, changes) =>
    Stream.callback<boolean>((queue) => {
      /** The rows are wider than the panel. Every comment then moves under its line. */
      const rowsOverflow = () => grid.querySelector(".docs-pseudo-comment") !== null && grid.scrollWidth > grid.clientWidth + 1;
      const placeComments = () => {
        const rows = [...grid.querySelectorAll<HTMLElement>(".docs-pseudo-row")];
        for (const row of rows) row.removeAttribute("data-note-below");
        if (grid.dataset.notes === "below") return;
        for (let pass = 0; pass < rows.length; pass += 1) {
          const wrapped = rows.filter((row) => {
            if (row.hasAttribute("data-note-below")) return false;
            const comment = row.querySelector<HTMLElement>(".docs-pseudo-comment");
            if (!comment) return false;
            const line = Number.parseFloat(getComputedStyle(comment).lineHeight) || Infinity;
            return comment.offsetHeight > 1.5 * line;
          });
          if (wrapped.length === 0) return;
          for (const row of wrapped) row.setAttribute("data-note-below", "");
        }
      };
      let current = args;
      let live = true;
      const check = () => {
        if (!current.below && rowsOverflow()) Queue.offerUnsafe(queue, true);
      };
      const remeasure = () => {
        if (live) placeComments();
      };
      const fonts = typeof document === "undefined" ? undefined : document.fonts;
      return Effect.acquireRelease(
        Effect.sync(() => {
          check();
          placeComments();
          void fonts?.ready.then(remeasure);
          fonts?.addEventListener?.("loadingdone", remeasure);
          if (typeof ResizeObserver === "undefined") return undefined;
          let width = Math.round(grid.clientWidth);
          const observer = new ResizeObserver(() => {
            const next = Math.round(grid.clientWidth);
            if (next === width) return;
            width = next;
            if (current.below) Queue.offerUnsafe(queue, false);
            else check();
            placeComments();
          });
          observer.observe(grid);
          return observer;
        }),
        (observer) =>
          Effect.sync(() => {
            live = false;
            fonts?.removeEventListener?.("loadingdone", remeasure);
            observer?.disconnect();
          }),
      ).pipe(
        Effect.andThen(
          Effect.forkScoped(
            Stream.runForEach(changes, (next) =>
              Effect.sync(() => {
                current = next;
                check();
                placeComments();
              })),
          ),
        ),
      );
    }),
);

const PseudocodeGridProps = Schema.Struct({
  /** The escaped and highlighted rows. */
  html: Schema.String,
  diff: Schema.Boolean,
});

const PseudocodeGridModel = Schema.Struct({ notesBelow: Schema.Boolean });

export const PseudocodeGridMessage = UiSchema.TaggedEnum({
  MeasuredNotesBelow: { below: Schema.Boolean },
});

const PseudocodeGridDef = Html.component({
  name: "PseudocodeGrid",
  props: PseudocodeGridProps,
  model: PseudocodeGridModel,
  message: PseudocodeGridMessage,
});

/** The pseudocode row grid (styles/code.css `.docs-pseudo-*`). */
export const PseudocodeGrid = PseudocodeGridDef.make({
  init: () => ({ notesBelow: false }),
  update: {
    MeasuredNotesBelow: ($, { below }) => (below === $.model.notesBelow ? $.model : $.evolve({ notesBelow: below })),
  },
  view: (h, { notesBelow }) =>
    h.div
      .class("hljs docs-pseudo-grid font-mono")
      .attrs({ "data-pseudo-diff": h.props.diff ? "true" : undefined, "data-notes": notesBelow ? "below" : undefined })
      .onMount(
        PlacePseudoComments({ below: notesBelow, html: h.props.html }).pipe(
          Mount.map((below) => PseudocodeGridMessage.MeasuredNotesBelow({ below })),
        ),
      )
      .children(MarkupNodes(h, h.props.html)),
});

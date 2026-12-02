import { Command } from "@effect/ui";
import { Duration, Effect, Schema } from "effect";

/**
 * Transient "recently changed" id set (CP9, TG9.3 — the D12 deliverable's
 * changed-id highlight half: apply → changed-id highlights + op summary +
 * one-click undo), for an Effect UI host to keep in its Model.
 *
 * A flash marks ids as highlighted for its own window (default ~2s). Ids are
 * refcounted: each flash holds its ids for its own full window, so an id
 * re-flashed mid-window stays lit until the LATEST window ends instead of
 * being clipped by the earlier flash's timer. Ids are opaque here: doc block
 * ids and canvas object ids share the set (the DOM marking side matches
 * whichever kind exists).
 *
 * The host keeps a `TransientHighlights` field, and on a flash:
 *
 *   FlashedIds: ($, { ids }) =>
 *     ids.length === 0 ? $.model : $.evolve({ highlights: (state) => flashHighlights(state, ids) })
 *       .run(WaitBeforeHighlightRelease.make({ ids, millis: HIGHLIGHT_MILLIS })
 *         .pipe(Command.map((ids) => Message.ReleasedHighlights({ ids })))),
 *   ReleasedHighlights: ($, { ids }) => $.evolve({ highlights: (state) => releaseHighlights(state, ids) }),
 *
 * and reads `highlightedIds(model.highlights)`. Each wait belongs to the host
 * instance, so its unmount cancels every pending window.
 */
export const TransientHighlights = Schema.Record(Schema.String, Schema.Number);
export type TransientHighlights = typeof TransientHighlights.Type;

/** The default highlight window, in ms. */
export const HIGHLIGHT_MILLIS = 2000;

export const emptyHighlights: TransientHighlights = {};

/** Holds `ids` for one more window. */
export const flashHighlights = (state: TransientHighlights, ids: ReadonlyArray<string>): TransientHighlights => {
  if (ids.length === 0) return state;
  const next = { ...state };
  for (const id of ids) next[id] = (next[id] ?? 0) + 1;
  return next;
};

/** Ends one window's hold on `ids`. An id goes once no window holds it. */
export const releaseHighlights = (state: TransientHighlights, ids: ReadonlyArray<string>): TransientHighlights => {
  const next = { ...state };
  for (const id of ids) {
    const remaining = next[id] ?? 0;
    if (remaining <= 1) delete next[id];
    else next[id] = remaining - 1;
  }
  return next;
};

/** The ids lit now. */
export const highlightedIds = (state: TransientHighlights): ReadonlySet<string> => new Set(Object.keys(state));

/**
 * Waits out one flash's window and returns its ids, for the host to release.
 * Concurrent: each flash keeps its own window.
 */
export const WaitBeforeHighlightRelease = Command.make(
  "WaitBeforeHighlightRelease",
  { args: { ids: Schema.Array(Schema.String), millis: Schema.Number } },
  ({ ids, millis }) => Effect.sleep(Duration.millis(millis)).pipe(Effect.as(ids)),
);

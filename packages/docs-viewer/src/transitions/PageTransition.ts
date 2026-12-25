import { Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { keepOutgoingNodes, runPageFade } from "./page-transition-timing";

export { pageTransitionTiming } from "./page-transition-timing";

export const PageTransitionPhase = Schema.Literals(["idle", "out", "wait", "in"]);
export type PageTransitionPhase = typeof PageTransitionPhase.Type;

export const PageTransitionProps = Schema.Struct({
  /** The page identity. A change fades the old page out and the new one in. */
  pageKey: Schema.String,
  /** False while the page's data loads: the old page stays (inert) until it is true. Default true. */
  ready: Schema.optionalKey(Schema.Boolean),
  className: Schema.optionalKey(Schema.String),
});
export type PageTransitionProps = typeof PageTransitionProps.Type;

const PageTransitionModel = Schema.Struct({
  /** The page on screen. It lags `pageKey` while the old page fades out and the new one loads. */
  displayedKey: Schema.String,
  phase: PageTransitionPhase,
});

export const PageTransitionMessage = UiSchema.TaggedEnum({
  StartedFadeOut: {},
  FinishedFadeOut: {},
  RevealedPage: { pageKey: Schema.String },
  FinishedFadeIn: {},
  ReturnedToPage: {},
});
type PageTransitionMessage = typeof PageTransitionMessage.Type;

/**
 * Runs the transition on the root element, as the React layout effects did:
 * a page key change (or a return to the displayed page) restarts the fade
 * out, `wait` plus `ready` reveals the new page, and `in` fades it in. Each
 * step that changes the phase is reported; `update` applies it. The mount
 * also keeps the outgoing page's nodes on screen while it leaves.
 */
export const RunPageTransition = Mount.makeStream(
  "RunPageTransition",
  {
    args: {
      pageKey: Schema.String,
      displayedKey: Schema.String,
      phase: PageTransitionPhase,
      ready: Schema.Boolean,
    },
  },
  (node: HTMLDivElement, _args, changes) =>
    Stream.callback<PageTransitionMessage>(Effect.fnUntraced(function*(queue) {
      const send = (message: PageTransitionMessage) => Queue.offerUnsafe(queue, message);
      const state = {
        keys: null as string | null,
        cancelOut: null as (() => void) | null,
        cancelIn: null as (() => void) | null,
        inFor: null as string | null,
        revealed: null as string | null,
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => keepOutgoingNodes(node)),
        (stop) =>
          Effect.sync(() => {
            stop();
            state.cancelOut?.();
            state.cancelIn?.();
          }),
      );
      yield* Stream.runForEach(changes, ({ pageKey, displayedKey, phase, ready }) =>
        Effect.sync(() => {
          // The requested key owns the outgoing fade, including rapid navigation.
          const keys = `${pageKey}\u0000${displayedKey}`;
          if (keys !== state.keys) {
            const first = state.keys === null;
            state.keys = keys;
            state.cancelOut?.();
            state.cancelOut = null;
            if (pageKey === displayedKey) {
              // `phase` can lag a StartedFadeOut still in the queue, so the update decides if there is a fade to end.
              if (!first) send(PageTransitionMessage.ReturnedToPage());
            } else {
              send(PageTransitionMessage.StartedFadeOut());
              state.cancelOut = runPageFade(node, "out", () => send(PageTransitionMessage.FinishedFadeOut()));
            }
          }
          if (phase === "wait" && ready && pageKey !== displayedKey && state.revealed !== pageKey) {
            state.revealed = pageKey;
            send(PageTransitionMessage.RevealedPage({ pageKey }));
          }
          if (phase !== "wait") state.revealed = null;
          const inFor = phase === "in" ? displayedKey : null;
          if (inFor !== state.inFor) {
            state.inFor = inFor;
            state.cancelIn?.();
            state.cancelIn = inFor === null ? null : runPageFade(node, "in", () => send(PageTransitionMessage.FinishedFadeIn()));
          }
        })
      ).pipe(Effect.forkScoped);
    })),
);

const PageTransitionDef = Html.component({
  name: "PageTransition",
  props: PageTransitionProps,
  model: PageTransitionModel,
  message: PageTransitionMessage,
  slots: ["children"],
});

/**
 * Keeps the outgoing page on screen until its fade finishes and the next page
 * is ready. Same-page edits render immediately: only a page identity change
 * runs a fade. The old page is inert while it leaves, so its controls cannot
 * act against the newly requested route; its components unmount when the
 * key changes (an editor's save flush runs then).
 *
 *   PageTransition(h, { props: { pageKey, ready }, slots: { children: [page] } })
 */
export const PageTransition = PageTransitionDef.make({
  init: ($) => ({ displayedKey: $.props.pageKey, phase: "idle" as const }),
  update: {
    StartedFadeOut: ($) => $.evolve({ phase: "out" }),
    FinishedFadeOut: ($) => ($.model.phase === "out" ? $.evolve({ phase: "wait" }) : $.model),
    RevealedPage: ($, { pageKey }) =>
      $.model.phase === "wait" ? $.evolve({ displayedKey: pageKey, phase: "in" }) : $.model,
    FinishedFadeIn: ($) => ($.model.phase === "in" ? $.evolve({ phase: "idle" }) : $.model),
    ReturnedToPage: ($) =>
      $.model.phase === "out" || $.model.phase === "wait" ? $.evolve({ phase: "idle" }) : $.model,
  },
  view: (h, model) => {
    const { pageKey, className } = h.props;
    const ready = h.props.ready ?? true;
    const samePage = model.displayedKey === pageKey;
    const current = samePage && ready;
    return h.div
      .onMount(RunPageTransition({ pageKey, displayedKey: model.displayedKey, phase: model.phase, ready }))
      .class(className)
      .attr("data-docs-page-transition", model.phase)
      .attr("aria-busy", current ? "false" : "true")
      .attr("inert", !current || model.phase === "out" || model.phase === "wait" ? "" : undefined)
      .style({ opacity: model.phase === "wait" ? "0" : undefined })
      .children(samePage ? h.slots.children : null);
  },
});

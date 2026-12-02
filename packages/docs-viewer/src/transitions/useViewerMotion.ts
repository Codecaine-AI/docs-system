import { Mount } from "@effect/ui";
import { HtmlSubscription } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";
import { makeViewerMotion } from "./viewer-motion";

export { CLOSE_MS, makeViewerMotion, type ViewerCloseOptions, type ViewerMotion } from "./viewer-motion";

/**
 * Closes a full-screen viewer on Escape while it is open. A non-modal dialog
 * gets no Escape cancel, so a host lists this in its `subscriptions`:
 *
 *   subscriptions: ({ model }) => [ViewerEscape(model.viewerOpen, Message.PressedViewerEscape())]
 *
 * It listens on the document (main listened on the window, one step later in
 * the same bubble) and cancels the key's default.
 */
export const ViewerEscape = <Msg>(open: boolean, message: Msg) =>
  open && HtmlSubscription.onDocument("keydown", ({ key }) => (key === "Escape" ? message : undefined), { preventDefault: true });

/**
 * The inline-to-viewer motion, as the Mount of the viewer element (the dialog,
 * styled `transform-origin: top left`). On mount it grows the viewer out of
 * the preview that `origin` selects (a CSS selector on the document, such as
 * `#preview-id`); the host renders the viewer once it is open. When `closing`
 * turns true it shrinks the viewer back onto that preview: `content` (a
 * selector inside the viewer) lands on `target` (a selector inside the
 * preview, default the preview itself), and `contentAspect` is the width over
 * height of a drawing fitted inside `content`. It reports `"closed"` when the
 * close motion ends, at once when nothing can animate; the host then stops
 * rendering the viewer. Unmount cancels every running animation.
 *
 *   h.dialog.onMount(AnimateViewer({ origin: "#p1", closing: model.closing, content: ".expanded", target: "svg", contentAspect: null })
 *     .pipe(Mount.map(() => Message.FinishedViewerClose())))
 */
export const AnimateViewer = Mount.makeStream(
  "AnimateViewer",
  {
    args: {
      origin: Schema.String,
      closing: Schema.Boolean,
      content: Schema.NullOr(Schema.String),
      target: Schema.NullOr(Schema.String),
      contentAspect: Schema.NullOr(Schema.Number),
    },
  },
  (viewer: HTMLElement, args, changes) =>
    Stream.callback<"closed">(Effect.fnUntraced(function*(queue) {
      const motion = yield* Effect.acquireRelease(
        Effect.sync(() => {
          const motion = makeViewerMotion();
          motion.captureOrigin(viewer.ownerDocument.querySelector<HTMLElement>(args.origin));
          motion.animateOpen(viewer);
          return motion;
        }),
        (motion) => Effect.sync(() => motion.cancel()),
      );
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          if (!next.closing) return;
          const preview = viewer.ownerDocument.querySelector<HTMLElement>(next.origin);
          motion.animateClose(viewer, preview, () => Queue.offerUnsafe(queue, "closed"), {
            content: next.content === null ? null : viewer.querySelector<HTMLElement>(next.content),
            target: next.target === null ? preview : preview?.querySelector<HTMLElement>(next.target) ?? preview,
            ...(next.contentAspect === null ? {} : { contentAspect: next.contentAspect }),
          });
        })
      ).pipe(Effect.forkScoped);
    })),
);

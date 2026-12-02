import { Mount } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Effect, Queue, Schema, Stream } from "effect";

/**
 * Edits the page H1 in place: Enter or blur commits, Escape reverts. A
 * commit of an empty or unchanged title restores the title text at once; any
 * other commit is reported for the page to save. The args carry the title
 * the page shows, without restarting the mount.
 */
const EditPageTitle = Mount.makeStream(
  "EditPageTitle",
  { args: { title: Schema.String } },
  (node: HTMLHeadingElement, args, changes) =>
    Stream.callback<string>(Effect.fnUntraced(function*(queue) {
      let title = args.title;
      // Escape sets this, so the blur that follows restores instead of committing.
      let revert = false;
      const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === "Enter") {
          event.preventDefault();
          node.blur();
        } else if (event.key === "Escape") {
          revert = true;
          node.blur();
        }
      };
      const onBlur = () => {
        if (revert) {
          revert = false;
          node.textContent = title;
          return;
        }
        const next = (node.textContent ?? "").replace(/\s+/g, " ").trim();
        if (!next || next === title) {
          node.textContent = title;
          return;
        }
        Queue.offerUnsafe(queue, next);
      };
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          node.addEventListener("keydown", onKeyDown);
          node.addEventListener("blur", onBlur);
        }),
        () =>
          Effect.sync(() => {
            node.removeEventListener("keydown", onKeyDown);
            node.removeEventListener("blur", onBlur);
          }),
      );
      yield* Stream.runForEach(changes, (next) => Effect.sync(() => void (title = next.title))).pipe(Effect.forkScoped);
    })),
);

export type PageTitleOptions<M> = {
  readonly path: string;
  /** doc.json's title, or the folder name when the title is empty. */
  readonly title: string;
  /** Bumped when a failed save must put the shown title back: the H1 mounts fresh. */
  readonly titleEpoch: number;
  readonly isStatic: boolean;
  /** The edited title, trimmed and different from `title`. */
  readonly onCommit: (title: string) => M;
};

/**
 * Fixed page furniture, not a block: it lives outside the editor and the
 * renderer, so it can't be selected or dragged. It shows doc.json's title;
 * a click edits it, and the bundle folder (so the URL) keeps its name.
 *
 * The wrapper is the title's LANE: it gives the h1 the same text measure a
 * paragraph block gets, so the title wraps on the same right edge as the
 * prose beneath it. It carries the body font-size (`--style-font-size`) because
 * the measure is in `ch`, which resolves against the font-size of the element
 * the cap sits on. The h1's own size is in `rem`, so the wrapper's font-size
 * never reaches it. The h1 is keyed by path and title, so a save or a
 * navigation always mounts it with clean text.
 */
export const PageTitle = <M>(h: Html.H<M>, { path, title, titleEpoch, isStatic, onCommit }: PageTitleOptions<M>) => {
  const heading = h.h1
    .key(`${path}\n${title}\n${titleEpoch}`)
    .class("docs-page-title")
    .attrs({ contenteditable: isStatic ? "false" : "true", spellcheck: "false" })
    .children(title);
  return h.div
    .key("page-title")
    .class("w-full max-w-[var(--style-content-width,var(--ds-layout-lane-text))] text-[length:var(--style-font-size,var(--ds-font-size-reading))]")
    .children(isStatic ? heading : heading.onMount(EditPageTitle({ title }).pipe(Mount.map(onCommit))));
};

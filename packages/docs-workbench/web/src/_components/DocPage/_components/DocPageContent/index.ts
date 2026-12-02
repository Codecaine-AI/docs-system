import { Mount } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Effect, Schema, Stream } from "effect";
import type { DocView } from "../../../../../../../docs-viewer/src/effect-ui/view";
import type { BacklinkRow } from "../../../../data/api";
import type { WorkbenchMode } from "../../types";
import { markChangedTargets } from "./mark-changed";
import { Backlinks } from "./_components/Backlinks";
import { PageTitle } from "./_components/PageTitle";

/**
 * Marks the changed-id flash (`data-docs-changed`) on the content's block and
 * canvas-object elements, and clears it when the ids or the content change.
 * The editor's own blocks are left alone: ProseMirror owns that DOM and draws
 * its flash as a decoration. `token` names the content the marks were set on,
 * so new content is marked again.
 */
const MarkChangedTargets = Mount.makeStream(
  "MarkChangedTargets",
  { args: { ids: Schema.Array(Schema.String), token: Schema.String } },
  (node: HTMLDivElement, args, changes) =>
    Stream.callback<never>(Effect.fnUntraced(function*() {
      let clear = markChangedTargets(node, args.ids);
      yield* Effect.addFinalizer(() => Effect.sync(() => clear()));
      yield* Stream.runForEach(changes, (next) =>
        Effect.sync(() => {
          clear();
          clear = markChangedTargets(node, next.ids);
        })).pipe(Effect.forkScoped);
    })),
);

export type DocPageContentOptions<M> = {
  readonly isLoading: boolean;
  readonly path: string;
  readonly title: string;
  readonly titleEpoch: number;
  readonly error: string | null;
  readonly doc: DocDocument | null;
  readonly mode: WorkbenchMode;
  /** Remount key of the content: bumped when another actor changes an embedded canvas, so the embeds refetch. */
  readonly canvasEpoch: number;
  readonly labPanelVisible: boolean;
  readonly labPanelWidth: number;
  readonly isStatic: boolean;
  readonly sidePeekOpen: boolean;
  /** Centered page column (layout.alignment = "centered" with no right-side panel open). */
  readonly centered: boolean;
  readonly highlightedIds: ReadonlyArray<string>;
  /** Names the rendered content for the changed-id marks: the doc hash and the mode. */
  readonly markToken: string;
  readonly backlinks: ReadonlyArray<BacklinkRow>;
  readonly onCommitTitle: (title: string) => M;
  /** The read-only renderer, the editor, or the annotate surface. */
  readonly body: DocView<M>;
  /** The floating lab panel. */
  readonly labPanel: DocView<M>;
};

// The lab rail's footprint, reserved as right padding beside the content margin.
const reservedPadding = (labPanelWidth: number) =>
  `calc(var(--docs-page-margin, var(--style-content-margin, 88px)) + ${labPanelWidth + 36}px)`;

/**
 * The page: its loading and error states, or the scroller with the title,
 * the body and the backlinks, and the floating lab panel beside it.
 */
export const DocPageContent = <M>(h: Html.H<M>, options: DocPageContentOptions<M>) => {
  const { isLoading, path, error, doc, mode, labPanelVisible, isStatic, sidePeekOpen, centered } = options;
  if (isLoading) {
    return h.div.key("loading").class("p-8 text-ui-lg text-muted-foreground").children(`Loading ${path}...`);
  }
  if (error) {
    return h.div.key("error").class("p-8 text-ui-lg").children(
      h.div.class("font-medium text-destructive").children("Failed to load doc bundle"),
      h.div.class("mt-1 text-muted-foreground").children(`${path}: ${error}`),
    );
  }
  if (!doc) return null;

  // Left-anchored FULL-WIDTH page: there is deliberately no `mx-auto max-w-…`
  // column. Each BLOCK claims its own lane inside the padded viewport
  // (docs-viewer render/block-layout.ts), so every left-justified block shares
  // one left rail while a wide table spends the extra room.
  //
  // The `88px` fallback MUST track the style rail's stock `layout.contentMargin`:
  // a knob at stock emits no var, so this literal is what renders by default.
  // `--docs-page-margin` is the shell's page margin (theme/app-shell.css).
  //
  // Prompt-lab geometry: the content reserves the lab panel's footprint as
  // RIGHT PADDING (animated with the panel's width) while the scroller spans
  // the region, so the scrollbar stays at the far right, past the panel.
  const frame = h.div
    .key(`content:${options.canvasEpoch}`)
    .attrs({
      "data-docs-content": "",
      "data-docs-lab-reserved": labPanelVisible ? "" : undefined,
      "data-docs-annotation-wash": mode === "annotate" ? "" : undefined,
      "data-docs-alignment": centered ? "centered" : "left",
    })
    .class("w-full px-[var(--docs-page-margin,var(--style-content-margin,88px))] pt-[var(--style-content-top,var(--ds-space-6))] pb-[var(--style-content-bottom,var(--ds-space-6))]");
  const content = (
    centered
      ? frame.style({
          // Centered column: max-width is the width plus both margins (border-box),
          // so the content box is exactly --style-centered-width.
          maxWidth: "calc(var(--style-centered-width, var(--ds-layout-lane-wide)) + 2 * var(--style-centered-margin, var(--ds-space-12)))",
          marginInline: "auto",
          paddingInline: "var(--style-centered-margin, var(--ds-space-12))",
        })
      : labPanelVisible
      ? frame.style({
          paddingRight: reservedPadding(options.labPanelWidth),
          transition: "padding-right var(--ds-motion-duration-slow) var(--ds-motion-easing-emphasized)",
        })
      : frame
  )
    .onMount(MarkChangedTargets({ ids: options.highlightedIds, token: options.markToken }))
    .children(
      PageTitle(h, {
        path,
        title: options.title,
        titleEpoch: options.titleEpoch,
        isStatic,
        onCommit: options.onCommitTitle,
      }),
      options.body,
      Backlinks(h, { isStatic, mode, backlinks: options.backlinks }),
    );

  return h.div.key("page").class("flex h-full min-h-0 flex-col").attr("data-docs-mode", mode).children(
    h.div.class("flex min-h-0 flex-1 overflow-hidden").children(
      h.div.class("relative min-h-0 min-w-0 flex-1").children(
        h.div.attr("data-docs-scroller", "").class("h-full min-h-0 overflow-y-auto").children(content),
        // The glass panel positions absolutely (top-right) against this `relative`
        // region and floats over the padding the content reserves.
        !isStatic && !sidePeekOpen ? options.labPanel : null,
      ),
    ),
  );
};

import { Mount } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import type { Renderer } from "@effect/ui";
import { Effect } from "effect";
import type { SiteConfig } from "../../data/api";
import { repoLinkLabel } from "../../_lib/utils";
import { GitBranchIcon } from "../../../../../docs-viewer/src/effect-ui/icons";
import { PlainIcon, SlidersHorizontalIcon } from "../../_lib/icons";

/**
 * Reports the topbar slot element once it is in the document. DocPage puts
 * its page actions (save state, undo, AI panel) in it.
 */
export const ReportTopbarSlot = Mount.make("ReportTopbarSlot", {}, (slot: HTMLSpanElement) => Effect.succeed(slot));

export type TopbarActionsOptions<M> = {
  readonly isStatic: boolean;
  readonly siteConfig: SiteConfig;
  readonly styleAvailable: boolean;
  readonly styleButton: Renderer.Ref<HTMLButtonElement>;
  readonly styleOpen: boolean;
  readonly sidePeekOpen: boolean;
  readonly exportReady: boolean;
  readonly onTopbarSlot: (slot: HTMLSpanElement) => M;
  readonly onStyle: M;
  readonly onExport: M;
};

/** The topbar's buttons, in order: the page-actions slot, the repo link (static), Style, Export. */
export const TopbarActions = <M>(h: Html.H<M>, options: TopbarActionsOptions<M>) => [
  h.span
    .key("page-actions")
    .class("contents")
    .onMount(ReportTopbarSlot().pipe(Mount.map(options.onTopbarSlot))),
  options.isStatic && options.siteConfig.repoUrl
    ? h.a
      .key("repo")
      .attrs({
        href: options.siteConfig.repoUrl,
        target: "_blank",
        rel: "noopener noreferrer",
        "data-docs-repo-link": "",
        title: `Source repository: ${options.siteConfig.repoUrl}`,
        class: "ds-shell-button",
      })
      .children(PlainIcon(GitBranchIcon(h, { "aria-hidden": "true" })), repoLinkLabel(options.siteConfig.repoUrl))
    : null,
  options.styleAvailable
    ? h.button
      .key("style")
      .ref(options.styleButton)
      .attrs({
        type: "button",
        class: "ds-shell-button docs-topbar-style",
        "aria-label": "Style",
        "aria-expanded": options.styleOpen ? "true" : "false",
        "aria-controls": "ds-inspector",
        // The side peek owns the right edge while it is open (it closed Style
        // and reopens it on close), as for the AI toggle: Style beside it
        // would leave the doc no room.
        title: options.sidePeekOpen ? "Close the document preview to use Style" : undefined,
      })
      .disabled(options.sidePeekOpen)
      .on("click", options.onStyle)
      .children(
        PlainIcon(SlidersHorizontalIcon(h, { "aria-hidden": "true" })),
        h.span.class("docs-topbar-label").children("Style"),
      )
    : null,
  // Last: if the bar still runs out of room (an undo notice beside a narrow
  // title), the actions scroll and Export goes first.
  !options.isStatic
    ? h.button
      .key("export")
      .attrs({ type: "button", class: "ds-shell-button" })
      .disabled(!options.exportReady)
      .on("click", options.onExport)
      .children("Export")
    : null,
];

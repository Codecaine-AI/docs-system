import type { Html } from "@effect/ui/html";

import type { DocOutlineSection } from "./outline-model";

export interface OutlineListProps<M> {
	readonly sections: ReadonlyArray<DocOutlineSection>;
	/** The block id selected by the scroll spy, if an outline anchor is active. */
	readonly activeBlockId: string | null;
	/** The host's message for a click on a section. The host scrolls with `ScrollToOutlineSection`. */
	readonly onSelectSection: (blockId: string) => M;
}

const ROW_CLASSES = [
	"flex w-full min-w-0 items-center border-l py-px pr-2 text-left text-[length:var(--ds-font-size-ui-2xs)] leading-[1.9] transition-colors",
	"ps-[calc(var(--ds-space-3)+var(--docs-outline-depth)*var(--ds-space-3))]",
	"focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--docs-outline-focus,var(--annotation-accent,currentColor))] focus-visible:ring-inset",
].join(" ");
const ACTIVE_CLASSES = "text-[color:var(--docs-outline-active-fg,var(--foreground,currentColor))]";
const IDLE_CLASSES =
	"border-transparent text-[color:var(--docs-outline-fg,var(--muted-foreground,currentColor))] hover:text-[color:var(--docs-outline-hover-fg,var(--foreground,currentColor))]";
const ACTIVE_MARKER = "var(--docs-outline-active-marker, var(--annotation-accent, currentColor))";

/**
 * Presentational document outline. Anchor discovery and scrolling stay in
 * `TrackOutlineSpy` and `ScrollToOutlineSection`; keeping this view dumb lets
 * the host choose its view. It returns the `<nav>` builder, so a host can
 * chain `.onMount(TrackOutlineSpy(...))` on it.
 *
 * Prompt-kit outline scale (brief view, not detailed): 11px rows, active =
 * left accent bar + foreground text only, never a full-row highlight.
 * Mirrors `PanelOutlineList` in the prompt lab.
 */
export const OutlineList = <M>(h: Html.H<M>, { sections, activeBlockId, onSelectSection }: OutlineListProps<M>) =>
	h.nav.attr("aria-label", "Document outline").class("min-w-0 overflow-y-auto overscroll-contain py-2").children(
		h.ol.class("m-0 list-none p-0").children(
			sections.map((section) => {
				const active = section.blockId === activeBlockId;
				return h.li.key(section.blockId).children(
					h.button
						.attr("type", "button")
						.attr("aria-current", active ? "location" : undefined)
						.attr("data-block-id", section.blockId)
						.on("click", () => onSelectSection(section.blockId))
						.class(`${ROW_CLASSES} ${active ? ACTIVE_CLASSES : IDLE_CLASSES}`)
						.style(
							active
								? { "--docs-outline-depth": String(section.depth), borderLeftColor: ACTIVE_MARKER }
								: { "--docs-outline-depth": String(section.depth) },
						)
						.attr("title", section.label)
						.children(h.span.class("min-w-0 truncate").children(section.label)),
				);
			}),
		),
	);

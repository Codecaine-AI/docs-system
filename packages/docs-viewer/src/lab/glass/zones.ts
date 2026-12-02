import type { Html } from "@effect/ui/html";
import type { DocView } from "../../effect-ui/view";
import { cn } from "../../ui/cn";

export type LabView = "system" | "context" | "state";

export interface PanelViewEntry {
	id: LabView;
	tokens: number;
}

export type PanelOutlineSection = {
	key: string;
	label: string;
	depth: number;
};

const ACCENT = "var(--docs-lab-selection-accent, var(--annotation-accent, #8b5cf6))";

/** One titled zone of the lab panel: a header row with an optional action, then its content. */
export const PanelZone = <M>(
	h: Html.H<M>,
	{ id, label, action, children }: { readonly id: string; readonly label: string; readonly action?: DocView<M>; readonly children: DocView<M> },
) =>
	h.section.attr("data-lab-zone", id).class("border-b border-[color:var(--docs-lab-zone-border,var(--border))] last:border-b-0").children(
		h.div
			.attr("data-lab-zone-header", "")
			.class("flex items-center gap-2 pb-1.5 pt-2.5 text-[length:var(--ds-font-size-ui-xs)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-[color:var(--docs-lab-zone-header-fg,var(--muted-foreground))] transition-colors")
			.children(
				h.span.children(label),
				action !== undefined && action !== null && action !== false
					? h.span.class("ml-auto flex items-center gap-2 normal-case tracking-normal").children(action)
					: undefined,
			),
		h.div.class("pb-3").children(children),
	);

/** The lab's view list: one row per view with its token estimate, and an optional subline under a row. */
export const PanelViewSwitcher = <M>(
	h: Html.H<M>,
	{ views, active, onSelect, rowSublines }: {
		readonly views: ReadonlyArray<PanelViewEntry>;
		readonly active: LabView;
		readonly onSelect: (view: LabView) => M;
		readonly rowSublines?: Partial<Record<LabView, DocView<M>>>;
	},
) =>
	h.div.class("flex flex-col").children(
		views.map((entry) => {
			const current = entry.id === active;
			const subline = rowSublines?.[entry.id];
			return h.div.key(entry.id).class("flex flex-col").children(
				h.button
					.attr("type", "button")
					.attr("data-lab-view", entry.id)
					.attr("aria-pressed", current ? "true" : "false")
					.on("click", () => onSelect(entry.id))
					.class(cn("flex w-full items-baseline gap-2 border-l py-1 pl-3 pr-1 text-left text-[length:var(--ds-font-size-ui-sm)] tracking-[var(--ds-letter-spacing-normal)] transition-colors", current ? "text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"))
					.style(current ? { borderLeftColor: ACCENT } : {})
					.children(
						h.span.children(entry.id),
						h.span
							.class("ml-auto text-[length:var(--ds-font-size-micro)] tabular-nums text-muted-foreground/50")
							.attr("title", `Estimated tokens in the ${entry.id} view`)
							.children(entry.tokens.toLocaleString()),
					),
				subline !== undefined && subline !== null && subline !== false && subline !== ""
					? h.div
						.attr("data-lab-view-subline", entry.id)
						.class("border-l border-transparent pb-1 pl-3 text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-micro)]")
						.children(subline)
					: undefined,
			);
		}),
	);

/** The prompt lab's compact outline: one button per section, the active one with a left accent rail. */
export const PanelOutlineList = <M>(
	h: Html.H<M>,
	{ sections, activeRow, onSelect }: {
		readonly sections: ReadonlyArray<PanelOutlineSection>;
		readonly activeRow: number | null;
		readonly onSelect: (section: PanelOutlineSection) => M;
	},
) =>
	h.nav.attr("aria-label", "Document outline").class("flex flex-col").children(
		sections.map((section, index) => {
			const current = index === activeRow;
			return h.button
				.key(section.key)
				.attr("type", "button")
				.on("click", () => onSelect(section))
				.attr("aria-current", current ? "location" : undefined)
				.attr("title", section.label)
				.class(cn("border-l py-px pr-2 text-left text-[length:var(--ds-font-size-ui-2xs)] leading-[1.9] transition-colors", section.depth > 0 ? "pl-6" : "pl-3", current ? "text-foreground" : "border-transparent text-[color:var(--docs-navigation-fg,var(--foreground))] hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"))
				.style(current ? { borderLeftColor: ACCENT } : {})
				.children(h.span.class("block truncate").children(section.label));
		}),
	);

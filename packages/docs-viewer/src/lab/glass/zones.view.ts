// generated from src/lab/glass/zones.tsx@2904dd1d3997c3c77e54b3181c453e7317921e9d7a225d43e7cf6354d46bed17
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { cn } from "../../ui/cn"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

// React's style rule: a number gets px, except on a unitless property, and an empty value is left out.
const unitless = new Set(["animationIterationCount","aspectRatio","borderImageOutset","borderImageSlice","borderImageWidth","boxFlex","boxFlexGroup","boxOrdinalGroup","columnCount","columns","flex","flexGrow","flexPositive","flexShrink","flexNegative","flexOrder","gridArea","gridRow","gridRowEnd","gridRowSpan","gridRowStart","gridColumn","gridColumnEnd","gridColumnSpan","gridColumnStart","fontWeight","lineClamp","lineHeight","opacity","order","orphans","scale","tabSize","widows","zIndex","zoom","fillOpacity","floodOpacity","stopOpacity","strokeDasharray","strokeDashoffset","strokeMiterlimit","strokeOpacity","strokeWidth"])
const viewStyle = (style: object | null | undefined): Html.Style => {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(style ?? {})) {
    if (value === null || value === undefined || typeof value === "boolean" || value === "") continue
    out[name] = typeof value === "number" && value !== 0 && !unitless.has(name) && !name.startsWith("--")
      ? `${value}px`
      : String(value).trim()
  }
  return out as Html.Style
}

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

export const PanelZone = <M>(h: Html.H<M>, { id, label, action, children }: { id: string; label: string; action?: View.Input<M>; children: View.Input<M> }) => {
  return (
		h.section.attr("data-lab-zone", viewAria(id)).class("border-b border-[color:var(--docs-lab-zone-border,var(--border))] last:border-b-0").children(h.div.attr("data-lab-zone-header", "").class("flex items-center gap-2 pb-1.5 pt-2.5 text-[length:var(--ds-font-size-ui-xs)] font-medium uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-[color:var(--docs-lab-zone-header-fg,var(--muted-foreground))] transition-colors").children(h.span.children(viewChild(label)), viewChild(action && h.span.class("ml-auto flex items-center gap-2 normal-case tracking-normal").children(viewChild(action)))), h.div.class("pb-3").children(viewChild(children)))
	);
}

export const PanelViewSwitcher = <M>(h: Html.H<M>, { views, active, onSelect, rowSublines }: { views: PanelViewEntry[]; active: LabView; onSelect: (view: LabView) => M; rowSublines?: Partial<Record<LabView, View.Input<M>>> }) => {
  return (
		h.div.class("flex flex-col").children(viewChild(views.map((entry) => {
				const current = entry.id === active;
				const subline = rowSublines?.[entry.id];
				return (
					h.div.key(String(entry.id)).class("flex flex-col").children(h.button.attr("type", "button").attr("data-lab-view", viewAria(entry.id)).attr("aria-pressed", viewAria(current) as Html.Attributes["aria-pressed"]).on("click", () => onSelect(entry.id)).class(viewAttr(cn("flex w-full items-baseline gap-2 border-l py-1 pl-3 pr-1 text-left text-[length:var(--ds-font-size-ui-sm)] tracking-[var(--ds-letter-spacing-normal)] transition-colors", current ? "text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"))).style(viewStyle(current ? { borderLeftColor: ACCENT } : undefined)).children(h.span.children(viewChild(entry.id)), h.span.class("ml-auto text-[length:var(--ds-font-size-micro)] tabular-nums text-muted-foreground/50").attr("title", viewAttr(`Estimated tokens in the ${entry.id} view`)).children(viewChild(entry.tokens.toLocaleString()))), viewChild(subline && h.div.attr("data-lab-view-subline", viewAria(entry.id)).class("border-l border-transparent pb-1 pl-3 text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-micro)]").children(viewChild(subline))))
				);
			})))
	);
}

export const PanelOutlineList = <M>(h: Html.H<M>, { sections, activeRow, onSelect }: { sections: PanelOutlineSection[]; activeRow: number | null; onSelect: (section: PanelOutlineSection) => M }) => {
  return (
		h.nav.attr("aria-label", "Document outline").class("flex flex-col").children(viewChild(sections.map((section, index) => {
				const current = index === activeRow;
				return (
					h.button.key(String(section.key)).attr("type", "button").on("click", () => onSelect(section)).attr("aria-current", viewAria(current ? "location" : undefined) as Html.Attributes["aria-current"]).attr("title", viewAttr(section.label)).class(viewAttr(cn("border-l py-px pr-2 text-left text-[length:var(--ds-font-size-ui-2xs)] leading-[1.9] transition-colors", section.depth > 0 ? "pl-6" : "pl-3", current ? "text-foreground" : "border-transparent text-[color:var(--docs-navigation-fg,var(--foreground))] hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"))).style(viewStyle(current ? { borderLeftColor: ACCENT } : undefined)).children(h.span.class("block truncate").children(viewChild(section.label)))
				);
			})))
	);
}

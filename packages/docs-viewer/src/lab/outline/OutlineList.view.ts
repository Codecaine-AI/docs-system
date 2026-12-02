// generated from src/lab/outline/OutlineList.tsx@635c3802291b149cf54527ca3e0910307610ded92e7f1bcc6b0e9b4068087b1d
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { DocOutlineSection } from "./outline-model"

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

export interface OutlineListProps<M> {
  sections: DocOutlineSection[];
  /** The block id selected by the scroll spy, if an outline anchor is active. */
  activeBlockId: string | null;
  /** Navigates the document viewport to the selected heading. */
  scrollToSection: (blockId: string) => M;
}

export const OutlineList = <M>(h: Html.H<M>, {
  sections,
  activeBlockId,
  scrollToSection,
}: OutlineListProps<M>) => {
  return (
    h.nav.attr("aria-label", "Document outline").class("min-w-0 overflow-y-auto overscroll-contain py-2").children(h.ol.class("m-0 list-none p-0").children(viewChild(sections.map((section) => {
          const active = section.blockId === activeBlockId;
          return (
            h.li.key(String(section.blockId)).children(h.button.attr("type", "button").attr("aria-current", viewAria(active ? "location" : undefined) as Html.Attributes["aria-current"]).attr("data-block-id", viewAria(section.blockId)).on("click", () => scrollToSection(section.blockId)).class(viewAttr([
                  "flex w-full min-w-0 items-center border-l py-px pr-2 text-left text-[length:var(--ds-font-size-ui-2xs)] leading-[1.9] transition-colors",
                  "ps-[calc(var(--ds-space-3)+var(--docs-outline-depth)*var(--ds-space-3))]",
                  "focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[color:var(--docs-outline-focus,var(--annotation-accent,currentColor))] focus-visible:ring-inset",
                  active
                    ? "text-[color:var(--docs-outline-active-fg,var(--foreground,currentColor))]"
                    : "border-transparent text-[color:var(--docs-outline-fg,var(--muted-foreground,currentColor))] hover:text-[color:var(--docs-outline-hover-fg,var(--foreground,currentColor))]",
                ].join(" "))).style(viewStyle({
                    "--docs-outline-depth": section.depth,
                    ...(active
                      ? {
                          borderLeftColor:
                            "var(--docs-outline-active-marker, var(--annotation-accent, currentColor))",
                        }
                      : {}),
                  } as Readonly<Record<string, string | number | null | undefined>>)).attr("title", viewAttr(section.label)).children(h.span.class("min-w-0 truncate").children(viewChild(section.label))))
          );
        }))))
  );
}

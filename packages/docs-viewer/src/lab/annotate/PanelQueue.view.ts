// generated from src/lab/annotate/PanelQueue.tsx@133112b5c2decb21ebd5957c6178a3050db767cc69bd0c1656a37dcad0fb8407
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import type { RecordEntry } from "../session/request-queue"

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

export const FilterButton = <M>(h: Html.H<M>, { active, filter, onClick, children }: { active: boolean; filter: "open" | "done"; onClick: () => M; children: View.Input<M> }) => {
  return h.button.attr("type", "button").attr("data-docs-lab-filter", viewAria(filter)).attr("aria-pressed", viewAria(active) as Html.Attributes["aria-pressed"]).class("rounded-[var(--radius,2px)] border bg-[color:var(--background,#181818)] px-2 py-0.5 text-[length:var(--ds-font-size-ui-2xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#71717a))] transition-colors").style(viewStyle(active ? { borderColor: "var(--annotation-accent,#a99af5)", color: "var(--annotation-accent,#a99af5)" } : { borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))" })).on("click", onClick).children(viewChild(children));
}

export const GroupHeader = <M>(h: Html.H<M>, { label }: { label: string }) => {
  return h.div.class("px-1.5 pb-0.5 pt-2 text-[length:var(--ds-font-size-ui-2xs)] uppercase tracking-[var(--ds-letter-spacing-micro-wide)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#71717a))] first:pt-0.5").children(viewChild(label));
}

export const EmptyGroup = <M>(h: Html.H<M>, _props: Record<string, never> = {}) => {
  return h.div.class("px-1.5 py-0.5 text-[length:var(--ds-font-size-ui-2xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#71717a))]").children("empty");
}

export const ReplyDisclosure = <M>(h: Html.H<M>, { alias, thread, open, onToggle }: { alias: string; thread: RecordEntry["request"]["thread"]; open: boolean; onToggle: () => M }) => {
  if (thread.length === 0) return null;
  return h.div.class("mt-1").children(h.button.attr("type", "button").attr("data-docs-lab-thread-toggle", viewAria(alias)).attr("aria-expanded", viewAria(open) as Html.Attributes["aria-expanded"]).class("px-0.5 py-0.5 text-[length:var(--ds-font-size-ui-2xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#71717a))]").on("click", onToggle).children(viewChild(open ? "▾" : "▸"), " ", viewChild(thread.length), " ", viewChild(thread.length === 1 ? "reply" : "replies")), viewChild(open && h.div.class("mt-1 flex flex-col gap-1.5").children(viewChild(thread.map((message) => MessageBubble(h, { author: message.author, body: message.body }))))));
}

export const MessageBubble = <M>(h: Html.H<M>, { author, body }: { author: "user" | "agent"; body: string }) => {
  const user = author === "user";
  return h.div.attr("data-docs-lab-msg", viewAria(author)).class(`flex flex-col ${user ? "ml-auto items-end" : "mr-auto items-start"} max-w-[85%]`).attr("aria-label", viewAria(user ? `you: ${body}` : undefined) as Html.Attributes["aria-label"]).children(viewChild(user ? h.span.class("sr-only").children("you") : h.span.class("mb-0.5 px-1 text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-micro)] text-[color:var(--annotation-agent-accent,#2dd4bf)]").children("agent")), h.div.class(`rounded-[var(--radius,2px)] px-2.5 py-1.5 text-[length:var(--ds-font-size-ui-sm)] leading-[var(--ds-line-height-reading)] text-[color:var(--foreground,#e4e4e7)] ${user ? "bg-[color:var(--annotation-accent-fill,rgba(138,122,176,.11))]" : "bg-[color:var(--docs-panel-raise,var(--background,#232323))]"}`).children(viewChild(body)));
}

// generated from src/lab/changeset/ChangeSetCard.tsx@86928bebf53900a3fb2f0008e20d69bb8a0160518034768e06f4c1fbfcc35e6f
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { View } from "@effect/ui"
import type { Html } from "@effect/ui/html"
import { acceptDisabledReason, changesetDocRows, changesetEntryChip, changesetProgressLabel, changesetTreeOpRows, rejectDisabledReason, undoAvailable, type DocChangeSetView } from "./changeset-model"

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

export interface ChangeSetCardProps<M> {
	changeset: DocChangeSetView;
	/** The document currently open in the host viewer. */
	openDocPath?: string;
	busy?: "accepting" | "rejecting" | "undoing" | null;
	error?: string | null;
	onAccept?: () => M | Promise<void>;
	onReject?: () => M | Promise<void>;
	onUndo?: () => M | Promise<void>;
	onOpenDoc?: (docPath: string) => M;
}

const actionClassName = "rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] bg-transparent px-2 py-0.5 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))] disabled:cursor-not-allowed disabled:opacity-40";

export const ChangeSetCard = <M>(h: Html.H<M>, {
	changeset,
	openDocPath,
	busy = null,
	error = null,
	onAccept,
	onReject,
	onUndo,
	onOpenDoc,
}: ChangeSetCardProps<M>) => {
  const docRows = changesetDocRows(changeset);
  const treeOpRows = changesetTreeOpRows(changeset);
  const progressLabel = changesetProgressLabel(changeset);
  const acceptReason = acceptDisabledReason(changeset);
  const rejectReason = rejectDisabledReason(changeset);
  const isOpen = changeset.status === "open";
  const isBusy = busy !== null;
  const acceptLabel = busy === "accepting" ? "Accepting…" : "Accept";
  const rejectLabel = busy === "rejecting" ? "Rejecting…" : "Reject";
  const undoLabel = busy === "undoing" ? "Undoing…" : "Undo change-set";
  return (
		h.section.attr("data-docs-lab-changeset", viewAria(changeset.id)).class("flex flex-col gap-2 rounded-[var(--radius,2px)] border px-2.5 py-2").style(viewStyle({
				maxWidth: 560,
				background: "var(--docs-panel-raise,var(--background,#232323))",
				borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))",
			})).children(h.header.class("flex min-w-0 items-center gap-2").children(h.span.attr("data-docs-lab-changeset-status", viewAria(changeset.status)).class("shrink-0 rounded-[var(--radius,2px)] border px-1.5 py-0.5 text-[length:var(--ds-font-size-micro)] font-semibold uppercase tracking-[var(--ds-letter-spacing-micro)]").style(viewStyle({
						color: changeset.status === "applied" ? "var(--annotation-accept,#3fb950)" : changeset.status === "declined" ? "var(--annotation-reject,#f85149)" : "var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))",
						borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))",
					})).children(viewChild(changeset.status)), h.span.class("min-w-0 flex-1 truncate text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--foreground,#e4e4e7)]").children(viewChild(changeset.summary)), viewChild(progressLabel && h.span.class("shrink-0 text-[length:var(--ds-font-size-micro)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]").children(viewChild(progressLabel)))), viewChild(docRows.length > 0 && h.div.class("flex flex-col gap-1").attr("aria-label", "Changed documents").children(viewChild(docRows.map((row) => {
					const chip = changesetEntryChip(row);
					const chipTone = chip?.state === "stale"
						? "border-[color:var(--annotation-thread-accent,#d29922)] text-[color:var(--annotation-thread-accent,#d29922)]"
						: chip?.state === "accepted"
							? "border-[color:var(--annotation-accept,#3fb950)] text-[color:var(--annotation-accept,#3fb950)]"
							: "border-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]";
					return h.button.key(String(row.proposalId)).attr("type", "button").attr("data-docs-lab-changeset-row", viewAria(row.docPath)).attr("aria-current", viewAria(row.docPath === openDocPath ? "true" : undefined) as Html.Attributes["aria-current"]).class("flex min-w-0 items-center gap-1.5 rounded-[var(--radius,2px)] border px-2 py-1 text-left text-[length:var(--ds-font-size-ui-2xs)] hover:bg-[color:var(--docs-panel-hover,rgba(127,127,127,.12))]").style(viewStyle({ borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))" })).on("click", () => onOpenDoc?.(row.docPath)).children(h.span.class("min-w-0 flex-1 truncate text-[color:var(--foreground,#e4e4e7)]").children(viewChild(row.displayName)), h.span.class("shrink-0").style(viewStyle({ color: "var(--annotation-accept,#3fb950)" })).children("+", viewChild(row.addCount)), h.span.class("shrink-0").style(viewStyle({ color: "var(--annotation-reject,#f85149)" })).children("−", viewChild(row.delCount)), viewChild(chip && h.span.attr("data-docs-lab-changeset-entry-state", viewAria(chip.state)).attr("data-docs-lab-changeset-stale", viewAria(chip.state === "stale" ? "" : undefined)).attr("title", viewAttr(chip.title)).class(`shrink-0 rounded-[var(--radius,2px)] border px-1 text-[length:var(--ds-font-size-micro)] ${chipTone}`).children(viewChild(chip.label))));
				})))), viewChild(treeOpRows.length > 0 && h.div.class("flex flex-col gap-0.5 border-t pt-1.5 text-[length:var(--ds-font-size-ui-2xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]").style(viewStyle({ borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))" })).children(viewChild(treeOpRows.map((row) => h.div.key(String(row.key)).attr("data-docs-lab-changeset-treeop", viewAria(true)).children(viewChild(row.label)))))), viewChild(error && h.p.attr("data-docs-lab-changeset-error", viewAria(true)).class("text-[length:var(--ds-font-size-ui-2xs)]").style(viewStyle({ color: "var(--annotation-reject,#f85149)" })).children(viewChild(error))), viewChild(isOpen && h.footer.class("flex justify-end gap-1.5").children(h.button.attr("type", "button").attr("aria-label", "Reject change-set").disabled(Boolean(isBusy || rejectReason !== null)).attr("title", viewAttr(isBusy ? "Change-set action in progress" : rejectReason ?? "Reject change-set")).class(viewAttr(actionClassName)).on("click", () => void onReject?.()).children(viewChild(rejectLabel)), h.button.attr("type", "button").attr("aria-label", "Accept change-set").disabled(Boolean(isBusy || acceptReason !== null)).attr("title", viewAttr(isBusy ? "Change-set action in progress" : acceptReason ?? "Accept change-set")).class("rounded-[var(--radius,2px)] bg-[color:var(--annotation-accept,#3fb950)] px-3 py-0.5 text-[length:var(--ds-font-size-ui-xs)] font-semibold text-[color:var(--docs-action-on-accept,#06210d)] disabled:cursor-not-allowed disabled:opacity-40").on("click", () => void onAccept?.()).children(viewChild(acceptLabel)))), viewChild(undoAvailable(changeset) && h.footer.class("flex justify-end").children(h.button.attr("type", "button").attr("data-docs-lab-changeset-undo", viewAria(true)).attr("aria-label", "Undo change-set").disabled(Boolean(isBusy)).attr("title", viewAttr(isBusy ? "Change-set action in progress" : "Undo change-set")).class(viewAttr(actionClassName)).on("click", () => void onUndo?.()).children(viewChild(undoLabel)))))
	);
}

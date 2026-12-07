// Slice: changeset
import { placeAttrs } from "@codecaine-ai/design-system/place";
import type { Html } from "@effect/ui/html";

import {
	acceptDisabledReason,
	changesetDocRows,
	changesetEntryChip,
	changesetProgressLabel,
	changesetTreeOpRows,
	rejectDisabledReason,
	undoAvailable,
	type DocChangeSetView,
} from "./changeset-model";

export interface ChangeSetCardProps<M> {
	readonly changeset: DocChangeSetView;
	/** The document currently open in the host viewer. */
	readonly openDocPath?: string | undefined;
	readonly busy?: "accepting" | "rejecting" | "undoing" | null | undefined;
	readonly error?: string | null | undefined;
	/** The host's message for Accept. */
	readonly onAccept?: M | undefined;
	/** The host's message for Reject. */
	readonly onReject?: M | undefined;
	/** The host's message for Undo. */
	readonly onUndo?: M | undefined;
	/** The host's message for a click on a changed document's row. */
	readonly onOpenDoc?: ((docPath: string) => M) | undefined;
}

const actionClassName = "rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] bg-transparent px-2 py-0.5 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))] disabled:cursor-not-allowed disabled:opacity-40";

const BUSY_TITLE = "Change-set action in progress";

/** A compact, host-wired summary of a proposed multi-document change. Key it by `changeset.id` in a list. */
export const ChangeSetCard = <M>(
	h: Html.H<M>,
	{ changeset, openDocPath, busy = null, error = null, onAccept, onReject, onUndo, onOpenDoc }: ChangeSetCardProps<M>,
) => {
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

	return h.section
		.attrs(placeAttrs("changeset", changeset.id))
		.attr("data-docs-lab-changeset", changeset.id)
		.class("flex flex-col gap-2 rounded-[var(--radius,2px)] border px-2.5 py-2")
		.style({
			maxWidth: "560px",
			background: "var(--docs-panel-raise,var(--background,#232323))",
			borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))",
		})
		.children(
			h.header.class("flex min-w-0 items-center gap-2").children(
				h.span
					.attr("data-docs-lab-changeset-status", changeset.status)
					.class("shrink-0 rounded-[var(--radius,2px)] border px-1.5 py-0.5 text-[length:var(--ds-font-size-micro)] font-semibold uppercase tracking-[var(--ds-letter-spacing-micro)]")
					.style({
						color: changeset.status === "applied" ? "var(--annotation-accept,#3fb950)" : changeset.status === "declined" ? "var(--annotation-reject,#f85149)" : "var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))",
						borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))",
					})
					.children(changeset.status),
				h.span.class("min-w-0 flex-1 truncate text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--foreground,#e4e4e7)]").children(changeset.summary),
				progressLabel
					? h.span.class("shrink-0 text-[length:var(--ds-font-size-micro)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]").children(progressLabel)
					: undefined,
			),

			docRows.length > 0
				? h.div.class("flex flex-col gap-1").attr("aria-label", "Changed documents").children(
					docRows.map((row) => {
						const chip = changesetEntryChip(row);
						const chipTone = chip?.state === "stale"
							? "border-[color:var(--annotation-thread-accent,#d29922)] text-[color:var(--annotation-thread-accent,#d29922)]"
							: chip?.state === "accepted"
								? "border-[color:var(--annotation-accept,#3fb950)] text-[color:var(--annotation-accept,#3fb950)]"
								: "border-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]";
						return h.button
							.key(row.proposalId)
							.attr("type", "button")
							.attr("data-docs-lab-changeset-row", row.docPath)
							.attr("aria-current", row.docPath === openDocPath ? "true" : undefined)
							.class("flex min-w-0 items-center gap-1.5 rounded-[var(--radius,2px)] border px-2 py-1 text-left text-[length:var(--ds-font-size-ui-2xs)] hover:bg-[color:var(--docs-panel-hover,rgba(127,127,127,.12))]")
							.style({ borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))" })
							.on("click", () => onOpenDoc?.(row.docPath))
							.children(
								h.span.class("min-w-0 flex-1 truncate text-[color:var(--foreground,#e4e4e7)]").children(row.displayName),
								h.span.class("shrink-0").style({ color: "var(--annotation-accept,#3fb950)" }).children(`+${row.addCount}`),
								h.span.class("shrink-0").style({ color: "var(--annotation-reject,#f85149)" }).children(`−${row.delCount}`),
								chip
									? h.span
										.attr("data-docs-lab-changeset-entry-state", chip.state)
										.attr("data-docs-lab-changeset-stale", chip.state === "stale" ? "" : undefined)
										.attr("title", chip.title)
										.class(`shrink-0 rounded-[var(--radius,2px)] border px-1 text-[length:var(--ds-font-size-micro)] ${chipTone}`)
										.children(chip.label)
									: undefined,
							);
					}),
				)
				: undefined,

			treeOpRows.length > 0
				? h.div
					.class("flex flex-col gap-0.5 border-t pt-1.5 text-[length:var(--ds-font-size-ui-2xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]")
					.style({ borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))" })
					.children(treeOpRows.map((row) => h.div.key(row.key).attr("data-docs-lab-changeset-treeop", "true").children(row.label)))
				: undefined,

			error
				? h.p
					.attr("data-docs-lab-changeset-error", "true")
					.class("text-[length:var(--ds-font-size-ui-2xs)]")
					.style({ color: "var(--annotation-reject,#f85149)" })
					.children(error)
				: undefined,

			isOpen
				? h.footer.class("flex justify-end gap-1.5").children(
					h.button
						.attr("type", "button")
						.attr("aria-label", "Reject change-set")
						.disabled(isBusy || rejectReason !== null)
						.attr("title", isBusy ? BUSY_TITLE : rejectReason ?? "Reject change-set")
						.class(actionClassName)
						.on("click", () => onReject)
						.children(rejectLabel),
					h.button
						.attr("type", "button")
						.attr("aria-label", "Accept change-set")
						.disabled(isBusy || acceptReason !== null)
						.attr("title", isBusy ? BUSY_TITLE : acceptReason ?? "Accept change-set")
						.class("rounded-[var(--radius,2px)] bg-[color:var(--annotation-accept,#3fb950)] px-3 py-0.5 text-[length:var(--ds-font-size-ui-xs)] font-semibold text-[color:var(--docs-action-on-accept,#06210d)] disabled:cursor-not-allowed disabled:opacity-40")
						.on("click", () => onAccept)
						.children(acceptLabel),
				)
				: undefined,
			undoAvailable(changeset)
				? h.footer.class("flex justify-end").children(
					h.button
						.attr("type", "button")
						.attr("data-docs-lab-changeset-undo", "true")
						.attr("aria-label", "Undo change-set")
						.disabled(isBusy)
						.attr("title", isBusy ? BUSY_TITLE : "Undo change-set")
						.class(actionClassName)
						.on("click", () => onUndo)
						.children(undoLabel),
				)
				: undefined,
		);
};

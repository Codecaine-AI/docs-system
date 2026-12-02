import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { AliasChip } from "./InlineReviewBars";

export const ProposalActionBarProps = Schema.Struct({
	alias: Schema.String,
	author: Schema.optionalKey(Schema.Literals(["user", "agent"])),
	summary: Schema.String,
	/** Non-null disables Accept and is its tooltip. */
	acceptDisabledReason: Schema.NullOr(Schema.String),
	/** Non-null disables Reject and is its tooltip. */
	rejectDisabledReason: Schema.NullOr(Schema.String),
	/** True when the host takes revision feedback: Reject then opens the feedback strip (was `onRejectWithFeedback`). */
	withFeedback: Schema.optionalKey(Schema.Boolean),
});
export type ProposalActionBarProps = typeof ProposalActionBarProps.Type;

export const ProposalActionBarEvents = UiSchema.TaggedEnum({
	RequestedAccept: {},
	RequestedReject: {},
	RequestedRejectWithFeedback: { note: Schema.String },
});
export type ProposalActionBarEvents = typeof ProposalActionBarEvents.Type;

const ProposalActionBarModel = Schema.Struct({ showRejectStrip: Schema.Boolean, feedback: Schema.String });

const ProposalActionBarMessage = UiSchema.TaggedEnum({
	ClickedReject: {},
	ClickedAccept: {},
	UpdatedFeedback: { value: Schema.String },
	PressedFeedbackEnter: {},
	PressedFeedbackEscape: {},
	ClickedDiscard: {},
	ClickedRequestChanges: {},
});

const ProposalActionBarDef = Html.component({
	name: "ProposalActionBar",
	props: ProposalActionBarProps,
	model: ProposalActionBarModel,
	message: ProposalActionBarMessage,
	events: ProposalActionBarEvents,
});

const MUTED_BUTTON =
	"rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] bg-transparent px-2 py-0.5 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))] disabled:cursor-not-allowed disabled:opacity-40";

const closed = { showRejectStrip: false, feedback: "" } as const;

/** Action furniture above a staged document region. */
export const ProposalActionBar = ProposalActionBarDef.make({
	init: () => closed,
	update: {
		ClickedReject: ($) =>
			$.props.withFeedback === true ? $.evolve({ showRejectStrip: true }) : $.emit(ProposalActionBarEvents.RequestedReject()),
		ClickedAccept: ($) => $.emit(ProposalActionBarEvents.RequestedAccept()),
		UpdatedFeedback: ($, { value }) => $.evolve({ feedback: value }),
		PressedFeedbackEnter: ($) => {
			const note = $.model.feedback.trim();
			return note ? $.evolve(closed).emit(ProposalActionBarEvents.RequestedRejectWithFeedback({ note })) : $.model;
		},
		PressedFeedbackEscape: ($) => $.evolve({ showRejectStrip: false }),
		ClickedDiscard: ($) => $.evolve(closed).emit(ProposalActionBarEvents.RequestedReject()),
		ClickedRequestChanges: ($) => {
			const note = $.model.feedback.trim();
			return note ? $.evolve(closed).emit(ProposalActionBarEvents.RequestedRejectWithFeedback({ note })) : $.model;
		},
	},
	view: (h, model) => {
		const { alias, author, summary, acceptDisabledReason, rejectDisabledReason, withFeedback } = h.props;
		const note = model.feedback.trim();
		return h.div
			.attr("data-docs-lab-proposal-bar", alias)
			.class("flex flex-col gap-1.5 rounded-[var(--radius,2px)] border px-2.5 py-1")
			.style({
				maxWidth: "560px",
				background: "var(--docs-panel-raise,var(--background,#232323))",
				borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))",
			})
			.children(
				h.div.class("flex items-center gap-2.5").children(
					AliasChip(h, { alias, author }),
					h.span
						.class("min-w-0 flex-1 truncate text-[length:var(--ds-font-size-ui-2xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]")
						.children(summary),
					h.button
						.attr("type", "button")
						.attr("aria-label", `Reject ${alias}`)
						.disabled(rejectDisabledReason !== null)
						.attr("title", rejectDisabledReason ?? `Reject ${alias}`)
						.class(MUTED_BUTTON)
						.on("click", ProposalActionBarMessage.ClickedReject())
						.children("Reject"),
					h.button
						.attr("type", "button")
						.attr("aria-label", `Accept ${alias}`)
						.disabled(acceptDisabledReason !== null)
						.attr("title", acceptDisabledReason ?? `Accept ${alias}`)
						.class("rounded-[var(--radius,2px)] bg-[color:var(--annotation-accept,#3fb950)] px-3 py-0.5 text-[length:var(--ds-font-size-ui-xs)] font-semibold text-[color:var(--ds-dark-color-status-success-on-solid)] disabled:cursor-not-allowed disabled:opacity-40")
						.on("click", ProposalActionBarMessage.ClickedAccept())
						.children("Accept"),
				),
				model.showRejectStrip && rejectDisabledReason === null && withFeedback === true
					? h.div
						.attr("data-docs-lab-reject-strip", alias)
						.class("flex gap-1.5 border-t border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] pt-1.5")
						.children(
							h.input
								.value(model.feedback)
								.on("input", ({ value }) => ProposalActionBarMessage.UpdatedFeedback({ value }))
								.attr("placeholder", "What should change? Feedback reruns the agent…")
								.attr("aria-label", `Feedback for ${alias}`)
								.class("min-w-0 flex-1 rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] bg-[color:var(--docs-panel-input-bg,var(--background,#141414))] px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--foreground,#e4e4e7)] outline-none")
								.on(
									"keydown",
									({ key }) =>
										key === "Enter" && note
											? ProposalActionBarMessage.PressedFeedbackEnter()
											: key === "Escape"
												? ProposalActionBarMessage.PressedFeedbackEscape()
												: undefined,
									{ preventDefault: true },
								),
							h.button
								.attr("data-docs-lab-reject-discard", alias)
								.attr("type", "button")
								.class("rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] px-2 py-0.5 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]")
								.on("click", ProposalActionBarMessage.ClickedDiscard())
								.children("Discard"),
							h.button
								.attr("data-docs-lab-reject-feedback", alias)
								.attr("type", "button")
								.disabled(!note)
								.class("rounded-[var(--radius,2px)] bg-[color:var(--annotation-accent,#58a6ff)] px-2 py-0.5 text-[length:var(--ds-font-size-ui-xs)] font-semibold text-[color:var(--ds-color-text-on-solid)] disabled:cursor-not-allowed disabled:opacity-40")
								.on("click", ProposalActionBarMessage.ClickedRequestChanges())
								.children("Request changes"),
						)
					: undefined,
			);
	},
});


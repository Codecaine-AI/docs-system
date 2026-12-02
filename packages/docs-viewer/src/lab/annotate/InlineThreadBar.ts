import { UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema } from "effect";

import { AliasChip } from "./InlineReviewBars";

export const InlineThreadBarProps = Schema.Struct({
	alias: Schema.String,
	author: Schema.optionalKey(Schema.Literals(["user", "agent"])),
	/** The latest agent question, or the request body. */
	message: Schema.String,
});
export type InlineThreadBarProps = typeof InlineThreadBarProps.Type;

export const InlineThreadBarEvents = UiSchema.TaggedEnum({
	/** The trimmed, non-empty reply (was `onReply`). */
	RequestedReply: { body: Schema.String },
});
export type InlineThreadBarEvents = typeof InlineThreadBarEvents.Type;

const InlineThreadBarMessage = UiSchema.TaggedEnum({
	UpdatedReply: { value: Schema.String },
	PressedReplyEnter: {},
	ClickedReply: {},
});

const InlineThreadBarDef = Html.component({
	name: "InlineThreadBar",
	props: InlineThreadBarProps,
	model: Schema.Struct({ draft: Schema.String }),
	message: InlineThreadBarMessage,
	events: InlineThreadBarEvents,
});

const send = (draft: string) => {
	const body = draft.trim();
	return body ? InlineThreadBarEvents.RequestedReply({ body }) : null;
};

/** Amber waiting-on-human bar, rendered in document flow above its target. */
export const InlineThreadBar = InlineThreadBarDef.make({
	init: () => ({ draft: "" }),
	update: {
		UpdatedReply: ($, { value }) => $.evolve({ draft: value }),
		PressedReplyEnter: ($) => {
			const event = send($.model.draft);
			return event ? $.evolve({ draft: "" }).emit(event) : $.model;
		},
		ClickedReply: ($) => {
			const event = send($.model.draft);
			return event ? $.evolve({ draft: "" }).emit(event) : $.model;
		},
	},
	view: (h, model) => {
		const { alias, author, message } = h.props;
		return h.div
			.attr("data-docs-lab-thread-bar", alias)
			.class("flex flex-col gap-1.5 rounded-[var(--radius,2px)] border border-l-[length:var(--ds-border-width-rail)] py-1.5 pl-2.5 pr-2.5")
			.style({
				maxWidth: "560px",
				background: "var(--docs-panel-raise,var(--background,#232323))",
				borderColor: "color-mix(in srgb, var(--annotation-thread-accent,#d29922) 45%, transparent)",
			})
			.children(
				h.div.class("flex items-baseline gap-2").children(
					AliasChip(h, { alias, author }),
					h.span
						.class("min-w-0 flex-1 text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-ui)] text-[color:var(--foreground,#e4e4e7)]")
						.children(message),
				),
				h.div.class("flex gap-1.5").children(
					h.input
						.value(model.draft)
						.on("input", ({ value }) => InlineThreadBarMessage.UpdatedReply({ value }))
						.attr("placeholder", `Reply to ${alias}…`)
						.attr("aria-label", `Reply to ${alias}`)
						.class("min-w-0 flex-1 rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] bg-[color:var(--docs-panel-input-bg,var(--background,#141414))] px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--foreground,#e4e4e7)] outline-none")
						.on("keydown", ({ key }) => (key === "Enter" ? InlineThreadBarMessage.PressedReplyEnter() : undefined), { preventDefault: true }),
					h.button
						.attr("type", "button")
						.attr("aria-label", `Send reply to ${alias}`)
						.class("rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] px-2.5 py-0.5 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]")
						.on("click", InlineThreadBarMessage.ClickedReply())
						.children("Reply"),
				),
			);
	},
});

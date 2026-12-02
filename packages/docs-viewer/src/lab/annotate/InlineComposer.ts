// Slice: the inline annotation composer — spawns IN the document flow,
// directly above the clicked target (Cursor ⌘K feel, ported from
// prompt-kit's lab). No scope breadcrumb, no target label: what you clicked
// is the target, and the pinned ring already shows it.
//
// ONE gesture: Enter files the note into the queue. Node targets queue as
// `batch`, a document target queues as `global`. Esc cancels — handled by
// the lab's targeting container, which this bubbles to.
//
// Presentation matches prompt-kit's InlineComposer, painted with the docs
// annotation var family (--annotation-surface/-text/-muted/-border and the
// violet --annotation-accent set) so the box reads as the annotate layer's
// own violet identity, not the workbench panel chrome.
import { Component, Mount, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Effect, Schema } from "effect";

import { ArrowUpIcon, XIcon } from "../../effect-ui/icons";
import type { DocView } from "../../effect-ui/view";
import { DocRequestDisposition } from "../session/doc-edit-session";

export const InlineComposerProps = Schema.Struct({
	/** A document target queues a global request; all other targets queue batch work. */
	documentTarget: Schema.optionalKey(Schema.Boolean),
	/** The prefilled note. Read once, when the composer mounts. */
	initialValue: Schema.optionalKey(Schema.String),
});
export type InlineComposerProps = typeof InlineComposerProps.Type;

export const InlineComposerEvents = UiSchema.TaggedEnum({
	/** The trimmed, non-empty note and its disposition (was `onSubmit`). */
	RequestedSubmit: { body: Schema.String, disposition: DocRequestDisposition },
	/** The × button (was `onCancel`). Escape bubbles to the host's targeting container instead. */
	RequestedCancel: {},
});
export type InlineComposerEvents = typeof InlineComposerEvents.Type;

const ComposerTip = Schema.NullOr(Schema.Literals(["close", "queue"]));

const InlineComposerModel = Schema.Struct({
	body: Schema.String,
	/** The tooltip shown: a small bubble ABOVE the hovered control. */
	tip: ComposerTip,
	/** Hover state instead of a hover: class — the base color is a theme var set inline, which a utility class cannot override. */
	closeHover: Schema.Boolean,
});

const InlineComposerMessage = UiSchema.TaggedEnum({
	UpdatedBody: { value: Schema.String },
	PressedEnter: {},
	ClickedQueue: {},
	ClickedCancel: {},
	EnteredTip: { tip: Schema.Literals(["close", "queue"]) },
	LeftTip: {},
	EnteredClose: {},
	LeftClose: {},
});

const InlineComposerDef = Html.component({
	name: "InlineComposer",
	props: InlineComposerProps,
	model: InlineComposerModel,
	message: InlineComposerMessage,
	events: InlineComposerEvents,
});

/** Focuses the note on mount, with the caret at the end of a prefilled note, ready to append. */
export const FocusComposerInput = Mount.make("FocusComposerInput", { args: {} }, (textarea: HTMLTextAreaElement) =>
	Effect.sync(() => {
		textarea.focus();
		const end = textarea.value.length;
		if (end > 0) textarea.setSelectionRange(end, end);
		return Component.noop;
	}),
);

const TIP_CLASSES =
	"pointer-events-none absolute bottom-full left-1/2 z-[var(--ds-z-overlay)] mb-1.5 flex -translate-x-1/2 items-baseline gap-1.5 whitespace-nowrap rounded-[var(--radius,2px)] border border-[color:var(--annotation-border,rgba(173,157,208,.3))] bg-[color:var(--annotation-surface,#1c1c20)] px-2 py-1 text-[length:var(--ds-font-size-ui-2xs)] text-[color:var(--annotation-text,#e4e4e7)] shadow-[var(--ds-shadow-glass)]";

const disposition = (documentTarget: boolean | undefined): DocRequestDisposition => (documentTarget === true ? "global" : "batch");

/**
 * One box (Cursor-style): the container IS the input — no inner bordered
 * field, no footer line. × top-right cancels, the circular ↑ bottom-right
 * queues, and the hotkeys live in tooltips. Enter files a batch or global
 * request; Escape bubbles to the targeting container.
 */
export const InlineComposer = InlineComposerDef.make({
	init: ($) => ({ body: $.props.initialValue ?? "", tip: null, closeHover: false }),
	update: {
		UpdatedBody: ($, { value }) => $.evolve({ body: value }),
		PressedEnter: ($) => {
			const body = $.model.body.trim();
			return body ? $.emit(InlineComposerEvents.RequestedSubmit({ body, disposition: disposition($.props.documentTarget) })) : $.model;
		},
		ClickedQueue: ($) => {
			const body = $.model.body.trim();
			return body ? $.emit(InlineComposerEvents.RequestedSubmit({ body, disposition: disposition($.props.documentTarget) })) : $.model;
		},
		ClickedCancel: ($) => $.emit(InlineComposerEvents.RequestedCancel()),
		EnteredTip: ($, { tip }) => $.evolve({ tip }),
		LeftTip: ($) => $.evolve({ tip: null }),
		EnteredClose: ($) => $.evolve({ closeHover: true }),
		LeftClose: ($) => $.evolve({ closeHover: false }),
	},
	view: (h, model) => {
		const documentTarget = h.props.documentTarget === true;
		// Cursor-style tooltip: a small bubble ABOVE the control, instantly on
		// hover. Label first, then the key in muted small caps — `Close esc`,
		// `Queue ⏎`. Centered over the control.
		const tip = (name: "close" | "queue", label: string, keys: string, control: DocView<typeof InlineComposerMessage.Type>) =>
			h.span
				.class("relative inline-flex shrink-0")
				.on("pointerenter", InlineComposerMessage.EnteredTip({ tip: name }))
				.on("pointerleave", InlineComposerMessage.LeftTip())
				.children(
					control,
					model.tip === name
						? h.span
							.attr("data-docs-lab-composer-tip", "")
							.class(TIP_CLASSES)
							.children(
								label,
								h.span
									.class("text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-micro)] text-[color:var(--annotation-muted,#a1a1aa)]")
									.children(keys),
							)
						: undefined,
				);
		return h.div
			.attr("data-docs-lab-composer", "")
			.class("rounded-[var(--radius,2px)] border border-[color:var(--annotation-border,rgba(173,157,208,.3))] bg-[color:var(--annotation-surface,#1c1c20)] px-3 py-2.5 shadow-[var(--ds-shadow-glass)]")
			.style({ width: "min(var(--docs-composer-width, 640px), 100%)" })
			.children(
				h.div.class("flex items-start gap-2").children(
					h.textarea
						.onMount(FocusComposerInput())
						.attr("rows", "2")
						.value(model.body)
						.attr("placeholder", documentTarget ? "Note about the whole document" : "What should change here?")
						.class("w-full flex-1 resize-none bg-transparent text-[length:var(--ds-font-size-ui-sm)] leading-[var(--ds-line-height-ui)] text-[color:var(--annotation-text,#e4e4e7)] outline-none placeholder:text-[color:var(--annotation-muted,#a1a1aa)]")
						.on("input", ({ value }) => InlineComposerMessage.UpdatedBody({ value }))
						// Every Enter queues — modifiers included, so ⌘Enter/⇧Enter
						// muscle memory still files instead of silently doing nothing.
						// Escape bubbles to the targeting container, which clears the
						// pinned target (and with it this composer).
						.on("keydown", ({ key }) => (key === "Enter" ? InlineComposerMessage.PressedEnter() : undefined), { preventDefault: true }),
					tip(
						"close",
						"Close",
						"esc",
						h.button
							.attr("type", "button")
							.attr("aria-label", "Cancel")
							.class("grid h-6 w-6 shrink-0 place-items-center rounded-[var(--radius,2px)] transition-colors")
							.style({ color: model.closeHover ? "var(--annotation-danger,#f87171)" : "var(--annotation-muted,#a1a1aa)" })
							.on("pointerenter", InlineComposerMessage.EnteredClose())
							.on("pointerleave", InlineComposerMessage.LeftClose())
							.on("click", InlineComposerMessage.ClickedCancel())
							.children(XIcon(h, { "aria-hidden": "true", size: 14 })),
					),
				),
				h.div.class("mt-1.5 flex items-center justify-end").children(
					tip(
						"queue",
						documentTarget ? "Queue · document" : "Queue",
						"⏎",
						h.button
							.attr("type", "button")
							.attr("aria-label", "Queue")
							.attr("data-docs-lab-composer-action", disposition(h.props.documentTarget))
							.class("grid h-6 w-6 shrink-0 place-items-center rounded-full bg-[color:var(--annotation-active-bg,rgba(138,122,176,.16))] text-[color:var(--annotation-accent-lit,var(--annotation-accent,#ad9dd0))] transition-colors")
							.on("click", InlineComposerMessage.ClickedQueue())
							.children(ArrowUpIcon(h, { "aria-hidden": "true", size: 13 })),
					),
				),
			);
	},
});

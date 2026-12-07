// Slice: the AI panel's queue — a CHAT PANEL, same shape as prompt-kit's
// PanelQueue:
//
//   TOP BAR     pinned: Open/Done filters.
//   TRANSCRIPT  scrolls: open TARGET/DOCUMENT notes or closed-loop ✓/✕
//               records, then any host-provided tail. Filing order holds
//               within each section.
//   DOCK        pinned at the very bottom, chat-composer position: the
//               whole-document input. Enter files a document note.
import { placeAttrs } from "@codecaine-ai/design-system/place";
import { Subscription, UiSchema } from "@effect/ui";
import { Html } from "@effect/ui/html";
import { Schema, Stream } from "effect";

import type { DocView } from "../../effect-ui/view";
import {
	DocEditRequest,
	DocEditTarget,
	DocRequestDisposition,
	undoDisabledReason,
	type DocEditThreadMessage,
	type DocRequestFiling,
} from "../session/doc-edit-session";

/** Human-readable target label; raw ids are intentionally never needed here. A stable function. */
export type PanelQueueLabelForTarget = (target: DocEditTarget) => string;

const PanelQueueLabelForTarget = Schema.declare(
	(value: unknown): value is PanelQueueLabelForTarget => typeof value === "function",
);

const PanelQueueEntry = Schema.Struct({
	request: DocEditRequest,
	disposition: DocRequestDisposition,
	staged: Schema.Boolean,
	stateLabel: Schema.String,
	conflict: Schema.Boolean,
});

const PanelQueueRecord = Schema.Struct({
	request: DocEditRequest,
	disposition: DocRequestDisposition,
	ok: Schema.Boolean,
	stateLabel: Schema.String,
	targetLabel: Schema.String,
});

type PanelQueueEntry = typeof PanelQueueEntry.Type;
type PanelQueueRecord = typeof PanelQueueRecord.Type;

export const PanelQueueProps = Schema.Struct({
	/** `buildRequestQueue({ requests, proposals, conflictedAliases })`. */
	queue: Schema.Struct({
		queue: Schema.Array(PanelQueueEntry),
		records: Schema.Array(PanelQueueRecord),
		pipeline: Schema.String,
	}),
	labelForTarget: PanelQueueLabelForTarget,
	/** Alias of the most recently APPLIED request: the only undoable one (`session.undoableAlias`). */
	undoableAlias: Schema.optionalKey(Schema.String),
	/** Shows the dock input (was `onFileGlobal ?? session.onFileRequest`). */
	canFileGlobal: Schema.optionalKey(Schema.Boolean),
	/** Shows the reply input on waiting cards (was `session.onReplyToRequest`). */
	canReply: Schema.optionalKey(Schema.Boolean),
	/** Shows ✕ on unstaged cards (was `session.onDismissRequest`). */
	canDismiss: Schema.optionalKey(Schema.Boolean),
	/** Shows Undo on applied records (was `session.onUndo`). */
	canUndo: Schema.optionalKey(Schema.Boolean),
});
export type PanelQueueProps = typeof PanelQueueProps.Type;

export const PanelQueueEvents = UiSchema.TaggedEnum({
	/** A document note from the dock. The host files it with `onFileGlobal(body)`, or `session.onFileRequest(docNoteFiling(body))`. */
	RequestedFileGlobal: { body: Schema.String },
	/** Select a target in the document surface (was `onFocusTarget`). */
	RequestedFocusTarget: { target: DocEditTarget },
	/** Light a target in the document surface; null clears the light (was `onHoverTarget`). */
	RequestedHoverTarget: { target: Schema.NullOr(DocEditTarget) },
	/** `session.onReplyToRequest(alias, body)`. */
	RequestedReply: { alias: Schema.String, body: Schema.String },
	/** `session.onDismissRequest(requestId)`. */
	RequestedDismiss: { requestId: Schema.String },
	/** `session.onUndo(alias)`. */
	RequestedUndo: { alias: Schema.String },
});
export type PanelQueueEvents = typeof PanelQueueEvents.Type;

const PanelQueueView = Schema.Literals(["open", "done"]);

const PanelQueueModel = Schema.Struct({
	view: PanelQueueView,
	docDraft: Schema.String,
	/** Reply drafts of waiting cards, by alias. */
	replyDrafts: Schema.Record(Schema.String, Schema.String),
	/** Open reply threads of queue cards, by alias. */
	threadOpen: Schema.Record(Schema.String, Schema.Boolean),
	/** Open reply threads of records, by alias. */
	recordOpen: Schema.Record(Schema.String, Schema.Boolean),
	/** The waiting aliases last seen, so a card that starts waiting opens its thread. */
	waiting: Schema.Array(Schema.String),
});
type PanelQueueModel = typeof PanelQueueModel.Type;

const PanelQueueMessage = UiSchema.TaggedEnum({
	ClickedOpenFilter: {},
	ClickedDoneFilter: {},
	UpdatedDocDraft: { value: Schema.String },
	PressedDocEnter: {},
	EnteredCard: { target: DocEditTarget },
	LeftCard: {},
	ClickedCard: { target: DocEditTarget },
	ClickedDismiss: { requestId: Schema.String },
	UpdatedReply: { alias: Schema.String, value: Schema.String },
	PressedReplyEnter: { alias: Schema.String },
	ClickedReply: { alias: Schema.String },
	ClickedThreadToggle: { alias: Schema.String },
	ClickedRecordThreadToggle: { alias: Schema.String },
	ClickedUndo: { alias: Schema.String },
	ObservedWaiting: { aliases: Schema.Array(Schema.String) },
});
type PanelQueueMessage = typeof PanelQueueMessage.Type;

const PanelQueueDef = Html.component({
	name: "PanelQueue",
	props: PanelQueueProps,
	model: PanelQueueModel,
	message: PanelQueueMessage,
	events: PanelQueueEvents,
	slots: ["children"],
});

/** The filing a document note makes, with a new annotation id: for a host that files through `session.onFileRequest`. */
export const docNoteFiling = (body: string): DocRequestFiling => ({
	annotationId: globalThis.crypto?.randomUUID?.() ?? `docs-lab-${Date.now()}-${Math.random().toString(36).slice(2)}`,
	target: { kind: "doc" },
	body,
	disposition: "global",
});

const waitingAliases = (props: PanelQueueProps): ReadonlyArray<string> =>
	props.queue.queue.filter((entry) => entry.request.status === "waiting").map((entry) => entry.request.alias);

const openAll = (aliases: ReadonlyArray<string>): Record<string, boolean> =>
	Object.fromEntries(aliases.map((alias) => [alias, true]));

/** A filter change mounts fresh rows: waiting threads start open, records start closed, drafts start empty. */
const freshRows = (props: PanelQueueProps) => {
	const waiting = waitingAliases(props);
	return { threadOpen: openAll(waiting), recordOpen: {}, replyDrafts: {}, waiting };
};

/** A row shows the annotation that drives its request: `annotation:<id>`. A request with no annotation gets no place id. */
const annotationPlace = (request: DocEditRequest) => (request.annotationId ? placeAttrs("annotation", request.annotationId) : {});

const MUTED = "text-[color:var(--docs-muted-foreground,var(--muted-foreground,#71717a))]";

/**
 * Queue rail, chat-shaped: scrolling transcript (block notes, document
 * notes, closed-loop records, host tail in the `children` slot) over a
 * pinned composer dock (whole-document input).
 */
export const PanelQueue = PanelQueueDef.make({
	init: ($) => ({ view: "open" as const, docDraft: "", ...freshRows($.props) }),
	update: {
		ClickedOpenFilter: ($) => ($.model.view === "open" ? $.model : $.evolve({ view: "open", ...freshRows($.props) })),
		ClickedDoneFilter: ($) => ($.model.view === "done" ? $.model : $.evolve({ view: "done", ...freshRows($.props) })),
		UpdatedDocDraft: ($, { value }) => $.evolve({ docDraft: value }),
		PressedDocEnter: ($) => {
			const body = $.model.docDraft.trim();
			if (!body || $.props.canFileGlobal !== true) return $.model;
			const view = $.model.view === "open" ? {} : { view: "open" as const, ...freshRows($.props) };
			return $.evolve({ docDraft: "", ...view }).emit(PanelQueueEvents.RequestedFileGlobal({ body }));
		},
		EnteredCard: ($, { target }) => $.emit(PanelQueueEvents.RequestedHoverTarget({ target })),
		LeftCard: ($) => $.emit(PanelQueueEvents.RequestedHoverTarget({ target: null })),
		ClickedCard: ($, { target }) => $.emit(PanelQueueEvents.RequestedFocusTarget({ target })),
		ClickedDismiss: ($, { requestId }) => $.emit(PanelQueueEvents.RequestedDismiss({ requestId })),
		UpdatedReply: ($, { alias, value }) => $.evolve({ replyDrafts: (drafts) => ({ ...drafts, [alias]: value }) }),
		PressedReplyEnter: ($, { alias }) => {
			const body = ($.model.replyDrafts[alias] ?? "").trim();
			if (!body || $.props.canReply !== true) return $.model;
			return $.evolve({ replyDrafts: (drafts) => ({ ...drafts, [alias]: "" }) }).emit(PanelQueueEvents.RequestedReply({ alias, body }));
		},
		ClickedReply: ($, { alias }) => {
			const body = ($.model.replyDrafts[alias] ?? "").trim();
			if (!body || $.props.canReply !== true) return $.model;
			return $.evolve({ replyDrafts: (drafts) => ({ ...drafts, [alias]: "" }) }).emit(PanelQueueEvents.RequestedReply({ alias, body }));
		},
		ClickedThreadToggle: ($, { alias }) => $.evolve({ threadOpen: (open) => ({ ...open, [alias]: open[alias] !== true }) }),
		ClickedRecordThreadToggle: ($, { alias }) => $.evolve({ recordOpen: (open) => ({ ...open, [alias]: open[alias] !== true }) }),
		ClickedUndo: ($, { alias }) => $.emit(PanelQueueEvents.RequestedUndo({ alias })),
		ObservedWaiting: ($, { aliases }) => {
			const started = aliases.filter((alias) => !$.model.waiting.includes(alias));
			if (started.length === 0 && aliases.length === $.model.waiting.length) return $.model;
			return $.evolve({ waiting: aliases, threadOpen: (open) => ({ ...open, ...openAll(started) }) });
		},
	},
	// A card that starts waiting opens its thread. The key is the waiting
	// aliases, so each change of them delivers the current set once.
	subscriptions: ({ props }) => [
		Subscription.make("ObserveWaiting", waitingAliases(props).join("\n"), (key) =>
			Stream.make(PanelQueueMessage.ObservedWaiting({ aliases: key === "" ? [] : key.split("\n") }))),
	],
	view: (h, model) => {
		const { queue, canFileGlobal } = h.props;
		const documentEntries = queue.queue.filter((entry) => entry.disposition === "global");
		const targetEntries = queue.queue.filter((entry) => entry.disposition !== "global");
		const documentRecords = queue.records.filter((record) => record.disposition === "global");
		const targetRecords = queue.records.filter((record) => record.disposition !== "global");
		const group = (name: string, label: string, rows: ReadonlyArray<DocView<PanelQueueMessage>>): Array<DocView<PanelQueueMessage>> => [
			GroupHeader(h, `${name}-header`, label),
			...(rows.length > 0 ? rows : [EmptyGroup(h, `${name}-empty`)]),
		];
		const transcript = model.view === "open"
			? [
				...group("targets", "Targets", targetEntries.map((entry) => QueueRow(h, entry, model).key(`queue:${entry.request.alias}`))),
				...group("document", "Document", documentEntries.map((entry) => QueueRow(h, entry, model).key(`queue:${entry.request.alias}`))),
			]
			: [
				...group("targets", "Targets", targetRecords.map((record) => RecordRow(h, record, model).key(`record:${record.request.alias}`))),
				...group("document", "Document", documentRecords.map((record) => RecordRow(h, record, model).key(`record:${record.request.alias}`))),
			];
		return h.div.class("flex h-full min-h-0 flex-col").attr("data-docs-lab-session-rail", "").children(
			h.div
				.attr("data-docs-lab-queue-top-bar", "")
				.class("flex shrink-0 items-center justify-between gap-2 border-b border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] px-1.5 pb-2")
				.children(
					h.div.class("flex gap-1").children(
						FilterButton(h, model.view === "open", "open", PanelQueueMessage.ClickedOpenFilter()).children(`Open (${queue.queue.length})`),
						FilterButton(h, model.view === "done", "done", PanelQueueMessage.ClickedDoneFilter()).children(`Done (${queue.records.length})`),
					),
				),
			// THE TRANSCRIPT — everything filed, top-down like a chat; the dock
			// stays put below while this scrolls.
			h.div.class("flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto overscroll-contain").children(...transcript, h.slots.children),
			// THE DOCK — chat-composer position, pinned bottommost: the
			// whole-document input. Enter files a note.
			h.div.attr("data-docs-lab-queue-dock", "").class("mt-2 flex shrink-0 flex-col gap-2").children(
				h.div
					.attr("data-docs-lab-queue-dock-input", "")
					.class("flex border-t border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] pt-2.5")
					.children(
						canFileGlobal === true
							? h.input
								.attr("aria-label", "Message the whole document")
								.attr("placeholder", "Note about the whole document…")
								.class("min-w-0 w-full rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] bg-[color:var(--background,#181818)] px-2 py-1.5 text-[length:var(--ds-font-size-ui-sm)] outline-none focus:border-[color:var(--annotation-accent,#a99af5)]")
								.value(model.docDraft)
								.on("input", ({ value }) => PanelQueueMessage.UpdatedDocDraft({ value }))
								.on("keydown", ({ key }) => (key === "Enter" ? PanelQueueMessage.PressedDocEnter() : undefined), { preventDefault: true })
							: undefined,
					),
			),
		);
	},
});

const FilterButton = PanelQueueDef.fragment((h, active: boolean, filter: "open" | "done", onClick: PanelQueueMessage) =>
	h.button
		.attr("type", "button")
		.attr("data-docs-lab-filter", filter)
		.attr("aria-pressed", active ? "true" : "false")
		.class(`rounded-[var(--radius,2px)] border bg-[color:var(--background,#181818)] px-2 py-0.5 text-[length:var(--ds-font-size-ui-2xs)] ${MUTED} transition-colors`)
		.style(active ? { borderColor: "var(--annotation-accent,#a99af5)", color: "var(--annotation-accent,#a99af5)" } : { borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))" })
		.on("click", onClick));

const GroupHeader = PanelQueueDef.fragment((h, key: string, label: string) =>
	h.div
		.key(key)
		.class(`px-1.5 pb-0.5 pt-2 text-[length:var(--ds-font-size-ui-2xs)] uppercase tracking-[var(--ds-letter-spacing-micro-wide)] ${MUTED} first:pt-0.5`)
		.children(label));

const EmptyGroup = PanelQueueDef.fragment((h, key: string) =>
	h.div.key(key).class(`px-1.5 py-0.5 text-[length:var(--ds-font-size-ui-2xs)] ${MUTED}`).children("empty"));

const QueueRow = PanelQueueDef.fragment((h, entry: PanelQueueEntry, model: PanelQueueModel) => {
	const { request } = entry;
	const { labelForTarget, canDismiss, canReply } = h.props;
	const target = request.target.kind === "doc" ? null : request.target;
	const waiting = request.status === "waiting";
	const alias = request.alias;
	return h.div
		.attrs(annotationPlace(request))
		.attr("data-docs-lab-session-card", alias)
		.class(`group rounded-[var(--radius,2px)] border-l-2 px-1.5 py-1 transition-colors ${waiting ? "border-transparent" : "border-transparent hover:bg-[color:var(--ds-color-fill-hover)]"} ${target ? "cursor-pointer" : ""}`)
		.style(waiting ? { borderLeftColor: "color-mix(in srgb, var(--annotation-thread-accent,#f59e0b) 60%, transparent)" } : {})
		.on("pointerenter", () => (target ? PanelQueueMessage.EnteredCard({ target }) : undefined))
		.on("pointerleave", PanelQueueMessage.LeftCard())
		// A click on a button or the reply input goes to that control alone: the innermost element with a handler.
		.on("click", () => (target ? PanelQueueMessage.ClickedCard({ target }) : undefined))
		.children(
			h.div.class("flex items-baseline gap-2").children(
				h.span
					.attr("data-docs-lab-card-target", alias)
					.class("min-w-0 truncate text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--annotation-accent,#a99af5)]")
					.children(request.target.kind === "doc" ? "document" : labelForTarget(request.target)),
				h.span
					.attr("data-docs-lab-card-state", alias)
					.class("ml-auto shrink-0 text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-normal)]")
					.style(entry.staged ? { color: "var(--annotation-accept,#3fb950)" } : waiting ? { color: "var(--annotation-thread-accent,#f59e0b)" } : {})
					.children(entry.staged ? "staged" : ""),
				canDismiss === true && !entry.staged
					? h.button
						.attr("type", "button")
						.attr("aria-label", `Dismiss ${alias}`)
						.attr("title", `Dismiss ${alias} — removes it from the queue`)
						.class("shrink-0 text-[length:var(--ds-font-size-ui-xs)] leading-none text-transparent transition-colors group-hover:text-[color:var(--docs-muted-foreground,var(--muted-foreground,#71717a))] hover:!text-[color:var(--annotation-reject,#f85149)]")
						.on("click", PanelQueueMessage.ClickedDismiss({ requestId: request.id }))
						.children("✕")
					: undefined,
			),
			h.div.class("mt-1").children(MessageBubble(h, "user", request.body)),
			entry.conflict
				? h.p
					.attr("data-docs-lab-card-conflict", alias)
					.attr("title", "An accepted change touched this block after the note was filed.")
					.class("mt-0.5 text-[length:var(--ds-font-size-ui-2xs)] text-[color:var(--annotation-thread-accent,#f59e0b)]")
					.children("target changed since filed")
				: undefined,
			ReplyDisclosure(h, alias, request.thread, model.threadOpen[alias] === true, PanelQueueMessage.ClickedThreadToggle({ alias })),
			waiting && canReply === true
				? h.div.class("mt-1 flex gap-1.5").children(
					h.input
						.attr("aria-label", `Reply to unblock ${alias}`)
						.attr("placeholder", `Reply to unblock ${alias}…`)
						.class("min-w-0 flex-1 rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] bg-[color:var(--background,#181818)] px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] outline-none focus:border-[color:var(--annotation-thread-accent,#f59e0b)]")
						.value(model.replyDrafts[alias] ?? "")
						.on("input", ({ value }) => PanelQueueMessage.UpdatedReply({ alias, value }))
						.on("keydown", ({ key }) => (key === "Enter" ? PanelQueueMessage.PressedReplyEnter({ alias }) : undefined), { preventDefault: true })
						// Takes the click, so a click in the input does not focus the card's target.
						.on("click", () => undefined),
					h.button
						.attr("type", "button")
						.attr("aria-label", `Rail reply to ${alias}`)
						.class("rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] px-2 py-0.5 text-[length:var(--ds-font-size-ui-2xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]")
						.on("click", PanelQueueMessage.ClickedReply({ alias }))
						.children("Reply"),
				)
				: undefined,
		);
});

const RecordRow = PanelQueueDef.fragment((h, record: PanelQueueRecord, model: PanelQueueModel) => {
	const { request } = record;
	const { labelForTarget, canUndo } = h.props;
	const target = request.target.kind === "doc" ? null : request.target;
	const alias = request.alias;
	const undoReason = undoDisabledReason(h.props, alias);
	return h.div
		.attrs(annotationPlace(request))
		.attr("data-docs-lab-session-record", alias)
		.attr("data-docs-lab-record-state", record.stateLabel)
		.class(`rounded-[var(--radius,2px)] px-1.5 py-1 text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))] ${target ? "cursor-pointer hover:bg-[color:var(--ds-color-fill-hover)]" : ""}`)
		.on("click", () => (target ? PanelQueueMessage.ClickedCard({ target }) : undefined))
		.children(
			h.div.class("flex items-baseline gap-2 text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-ui)]").children(
				h.span.class("min-w-0 truncate text-[color:var(--annotation-accent,#a99af5)]").children(target ? labelForTarget(target) : "document"),
				h.span
					.class("ml-auto shrink-0")
					.style({ color: record.ok ? "var(--annotation-accept,#3fb950)" : "var(--annotation-reject,#f85149)" })
					.children(h.span.attr("aria-hidden", "true").children(record.ok ? "✓" : "✕"), ` ${record.stateLabel}`),
				request.status === "applied" && canUndo === true
					? h.button
						.attr("type", "button")
						.attr("aria-label", `Undo ${alias}`)
						.disabled(undoReason !== null)
						.attr("title", undoReason ?? `Undo ${alias}`)
						.attr("data-docs-lab-record-undo", request.id)
						.class("shrink-0 rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] px-2 text-[length:var(--ds-font-size-micro)] disabled:cursor-not-allowed disabled:opacity-40")
						.on("click", PanelQueueMessage.ClickedUndo({ alias }))
						.children("Undo")
					: undefined,
			),
			h.div.class("mt-1").children(MessageBubble(h, "user", request.body)),
			request.note?.trim()
				? h.p
					.attr("data-docs-lab-record-note", alias)
					.class(`mt-0.5 truncate text-[length:var(--ds-font-size-ui-2xs)] ${MUTED}`)
					.children(request.note)
				: undefined,
			ReplyDisclosure(h, alias, request.thread, model.recordOpen[alias] === true, PanelQueueMessage.ClickedRecordThreadToggle({ alias })),
		);
});

const ReplyDisclosure = PanelQueueDef.fragment((
	h,
	alias: string,
	thread: ReadonlyArray<DocEditThreadMessage>,
	open: boolean,
	onToggle: PanelQueueMessage,
) =>
	thread.length === 0
		? undefined
		: h.div.class("mt-1").children(
			h.button
				.attr("type", "button")
				.attr("data-docs-lab-thread-toggle", alias)
				.attr("aria-expanded", open ? "true" : "false")
				.class(`px-0.5 py-0.5 text-[length:var(--ds-font-size-ui-2xs)] ${MUTED}`)
				.on("click", onToggle)
				.children(`${open ? "▾" : "▸"} ${thread.length} ${thread.length === 1 ? "reply" : "replies"}`),
			open
				? h.div.class("mt-1 flex flex-col gap-1.5").children(
					thread.map((message) => MessageBubble(h, message.author, message.body).key(message.id)),
				)
				: undefined,
		));

const MessageBubble = PanelQueueDef.fragment((h, author: "user" | "agent", body: string) => {
	const user = author === "user";
	return h.div
		.attr("data-docs-lab-msg", author)
		.class(`flex flex-col ${user ? "ml-auto items-end" : "mr-auto items-start"} max-w-[85%]`)
		.attr("aria-label", user ? `you: ${body}` : undefined)
		.children(
			user
				? h.span.class("sr-only").children("you")
				: h.span.class("mb-0.5 px-1 text-[length:var(--ds-font-size-micro)] tracking-[var(--ds-letter-spacing-micro)] text-[color:var(--annotation-agent-accent,#2dd4bf)]").children("agent"),
			h.div
				.class(`rounded-[var(--radius,2px)] px-2.5 py-1.5 text-[length:var(--ds-font-size-ui-sm)] leading-[var(--ds-line-height-reading)] text-[color:var(--foreground,#e4e4e7)] ${user ? "bg-[color:var(--annotation-accent-fill,rgba(138,122,176,.11))]" : "bg-[color:var(--docs-panel-raise,var(--background,#232323))]"}`)
				.children(body),
		);
});

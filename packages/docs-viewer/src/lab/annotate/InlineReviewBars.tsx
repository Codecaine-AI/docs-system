"use client";

import { useRef, useState } from "react";

/** A compact request alias. Agent-authored aliases use the amber thread tone. */
export function AliasChip({
	alias,
	author,
}: {
	alias: string;
	author?: "user" | "agent";
}) {
	const agent = author === "agent";
	return (
		<span
			data-docs-lab-alias={alias}
			className="rounded-[var(--radius,2px)] border px-1 text-[length:var(--ds-font-size-micro)] font-bold"
			style={{
				color: agent
					? "var(--annotation-thread-accent,#d29922)"
					: "var(--annotation-accent,#58a6ff)",
				borderColor: agent
					? "color-mix(in srgb, var(--annotation-thread-accent,#d29922) 45%, transparent)"
					: "color-mix(in srgb, var(--annotation-accent,#58a6ff) 40%, transparent)",
			}}
		>
			{alias}
		</span>
	);
}

export interface ProposalActionBarProps {
	alias: string;
	author?: "user" | "agent";
	summary: string;
	/** Non-null disables Accept and is its tooltip. */
	acceptDisabledReason: string | null;
	/** Non-null disables Reject and is its tooltip. */
	rejectDisabledReason: string | null;
	onAccept: () => void;
	onReject: () => void;
	onRejectWithFeedback?: (note: string) => boolean | void | Promise<boolean | void>;
}

/** Action furniture above a staged document region. */
export function ProposalActionBar({
	alias,
	author,
	summary,
	acceptDisabledReason,
	rejectDisabledReason,
	onAccept,
	onReject,
	onRejectWithFeedback,
}: ProposalActionBarProps) {
	const [showRejectStrip, setShowRejectStrip] = useState(false);
	const [feedback, setFeedback] = useState("");
	const [submitting, setSubmitting] = useState(false);
	const note = feedback.trim();
	const closeFeedback = () => {
		setShowRejectStrip(false);
		setFeedback("");
	};
	const requestChanges = () => {
		if (!note || submitting) return;
		const result = onRejectWithFeedback?.(note);
		if (!(result instanceof Promise)) {
			if (result !== false) closeFeedback();
			return;
		}
		setSubmitting(true);
		void result.then(
			(submitted) => { if (submitted !== false) closeFeedback(); },
			() => { /* Keep the draft when the caller fails. */ },
		).finally(() => setSubmitting(false));
	};
	const discard = () => {
		onReject();
		closeFeedback();
	};

	return (
		<div
			data-docs-lab-proposal-bar={alias}
			className="flex flex-col gap-1.5 rounded-[var(--radius,2px)] border px-2.5 py-1"
			style={{
				maxWidth: 560,
				background: "var(--docs-panel-raise,var(--background,#232323))",
				borderColor: "var(--docs-panel-border,var(--border,#2b2b2b))",
			}}
		>
			<div className="flex items-center gap-2.5">
				<AliasChip alias={alias} author={author} />
				<span className="min-w-0 flex-1 truncate text-[length:var(--ds-font-size-ui-2xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]">
					{summary}
				</span>
				<button type="button" aria-label={`Reject ${alias}`} disabled={submitting || rejectDisabledReason !== null} title={rejectDisabledReason ?? `Reject ${alias}`} className="rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] bg-transparent px-2 py-0.5 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))] disabled:cursor-not-allowed disabled:opacity-40" onClick={onRejectWithFeedback ? () => setShowRejectStrip(true) : onReject}>
					Reject
				</button>
				<button type="button" aria-label={`Accept ${alias}`} disabled={submitting || acceptDisabledReason !== null} title={acceptDisabledReason ?? `Accept ${alias}`} className="rounded-[var(--radius,2px)] bg-[color:var(--annotation-accept,#3fb950)] px-3 py-0.5 text-[length:var(--ds-font-size-ui-xs)] font-semibold text-[color:var(--ds-dark-color-status-success-on-solid)] disabled:cursor-not-allowed disabled:opacity-40" onClick={onAccept}>
					Accept
				</button>
			</div>
			{showRejectStrip && rejectDisabledReason === null && onRejectWithFeedback ? (
				<div data-docs-lab-reject-strip={alias} className="flex gap-1.5 border-t border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] pt-1.5">
					<input
						value={feedback}
						disabled={submitting}
						onChange={(event) => setFeedback(event.currentTarget.value)}
						placeholder="What should change? Feedback reruns the agent…"
						aria-label={`Feedback for ${alias}`}
						className="min-w-0 flex-1 rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] bg-[color:var(--docs-panel-input-bg,var(--background,#141414))] px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--foreground,#e4e4e7)] outline-none"
						onKeyDown={(event) => {
							if (event.key === "Enter" && note) {
								event.preventDefault();
								requestChanges();
							} else if (event.key === "Escape") {
								event.preventDefault();
								setShowRejectStrip(false);
							}
							event.stopPropagation();
						}}
					/>
					<button data-docs-lab-reject-discard={alias} type="button" disabled={submitting} className="rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] px-2 py-0.5 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]" onClick={discard}>Discard</button>
					<button data-docs-lab-reject-feedback={alias} type="button" disabled={!note || submitting} className="rounded-[var(--radius,2px)] bg-[color:var(--annotation-accent,#58a6ff)] px-2 py-0.5 text-[length:var(--ds-font-size-ui-xs)] font-semibold text-[color:var(--ds-color-text-on-solid)] disabled:cursor-not-allowed disabled:opacity-40" onClick={requestChanges}>Request changes</button>
				</div>
			) : null}
		</div>
	);
}

export interface InlineThreadBarProps {
	alias: string;
	author?: "user" | "agent";
	/** The latest agent question, or the request body. */
	message: string;
	onReply: (body: string) => void;
}

/** Amber waiting-on-human bar, rendered in document flow above its target. */
export function InlineThreadBar({ alias, author, message, onReply }: InlineThreadBarProps) {
	const inputRef = useRef<HTMLInputElement | null>(null);
	const send = () => {
		const body = inputRef.current?.value.trim() ?? "";
		if (!body) return;
		onReply(body);
		if (inputRef.current) inputRef.current.value = "";
	};
	return (
		<div data-docs-lab-thread-bar={alias} className="flex flex-col gap-1.5 rounded-[var(--radius,2px)] border border-l-[length:var(--ds-border-width-rail)] py-1.5 pl-2.5 pr-2.5" style={{ maxWidth: 560, background: "var(--docs-panel-raise,var(--background,#232323))", borderColor: "color-mix(in srgb, var(--annotation-thread-accent,#d29922) 45%, transparent)" }}>
			<div className="flex items-baseline gap-2">
				<AliasChip alias={alias} author={author} />
				<span className="min-w-0 flex-1 text-[length:var(--ds-font-size-ui-xs)] leading-[var(--ds-line-height-ui)] text-[color:var(--foreground,#e4e4e7)]">{message}</span>
			</div>
			<div className="flex gap-1.5">
				<input ref={inputRef} placeholder={`Reply to ${alias}…`} aria-label={`Reply to ${alias}`} className="min-w-0 flex-1 rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] bg-[color:var(--docs-panel-input-bg,var(--background,#141414))] px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--foreground,#e4e4e7)] outline-none" onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); send(); } event.stopPropagation(); }} />
				<button type="button" aria-label={`Send reply to ${alias}`} className="rounded-[var(--radius,2px)] border border-[color:var(--docs-panel-border,var(--border,#2b2b2b))] px-2.5 py-0.5 text-[length:var(--ds-font-size-ui-xs)] text-[color:var(--docs-muted-foreground,var(--muted-foreground,#a1a1aa))]" onClick={send}>Reply</button>
			</div>
		</div>
	);
}

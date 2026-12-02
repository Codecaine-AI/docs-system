// Slice: the docs edit-session PROPS contract (the lab receives everything
// from a host container — it never fetches) plus the pure helpers that enforce
// the staged proposal ordering discipline.

import type { DocOp } from "@codecaine-ai/docs-model/doc-ops";
import { Schema } from "effect"

/**
 * Request lifecycle, mirroring the canvas queue vocabulary:
 * open → working → (waiting ↔) ready → applied | declined, with `resolved`
 * for requests closed without a proposal. `waiting` is the waiting-on-human
 * flag — those requests render an inline amber thread bar.
 */
export const DocEditRequestStatus = Schema.Literals(["open", "working", "waiting", "ready", "applied", "declined", "resolved", "failed"])
export type DocEditRequestStatus = typeof DocEditRequestStatus.Type

/** Where a filed request lives in a document. */
export const DocEditTarget = Schema.Union([Schema.Struct({ kind: Schema.mutableKey(Schema.Literal("block")), blockId: Schema.mutableKey(Schema.String), docPath: Schema.mutableKey(Schema.optionalKey(Schema.String)) }), Schema.Struct({ kind: Schema.mutableKey(Schema.Literal("text-range")), blockId: Schema.mutableKey(Schema.String), start: Schema.mutableKey(Schema.Number), end: Schema.mutableKey(Schema.Number), quote: Schema.mutableKey(Schema.String), docPath: Schema.mutableKey(Schema.optionalKey(Schema.String)) }), Schema.Struct({ kind: Schema.mutableKey(Schema.Literal("doc")), docPath: Schema.mutableKey(Schema.optionalKey(Schema.String)) })])
export type DocEditTarget = typeof DocEditTarget.Type

/** A request is either queued against a target or filed for the whole document. */
export const DocRequestDisposition = Schema.Literals(["batch", "global"])
export type DocRequestDisposition = typeof DocRequestDisposition.Type

export const DocEditThreadMessage = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  author: Schema.mutableKey(Schema.Literals(["user", "agent"])),
  body: Schema.mutableKey(Schema.String),
  at: Schema.mutableKey(Schema.String)
})
export type DocEditThreadMessage = typeof DocEditThreadMessage.Type

/** What the composer hands the host when a note is filed. */
export const DocRequestFiling = Schema.Struct({
  annotationId: Schema.mutableKey(Schema.String),
  disposition: Schema.mutableKey(DocRequestDisposition),
  target: Schema.mutableKey(DocEditTarget),
  body: Schema.mutableKey(Schema.String)
})
export type DocRequestFiling = typeof DocRequestFiling.Type

/** One R-alias request in the session queue. */
export const DocEditRequest = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  /** Normalized bundle path; absent means the open/session document. */
  docPath: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  /** Queue alias — "R1", "R2", agent-authored notes "A1"… Unique per session. */
  alias: Schema.mutableKey(Schema.String),
  /** The driving annotation, when the request came from the annotate flow. */
  annotationId: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  target: Schema.mutableKey(DocEditTarget),
  body: Schema.mutableKey(Schema.String),
  status: Schema.mutableKey(DocEditRequestStatus),
  /** Closing note recorded when the loop closed, e.g. the rejection reason. */
  note: Schema.mutableKey(Schema.optionalKey(Schema.String)),
  disposition: Schema.mutableKey(DocRequestDisposition),
  thread: Schema.mutableKey(Schema.mutable(Schema.Array(DocEditThreadMessage))),
  /** True when the original target no longer matches the current document. */
  targetChanged: Schema.mutableKey(Schema.optionalKey(Schema.Boolean))
})
export type DocEditRequest = typeof DocEditRequest.Type

// Port note (S-STRUCT): DocEditProposal stays a TypeScript type: it uses the imported type DocOp.
/**
 * A staged (not yet accepted) proposal. `ops` are applied locally by the
 * consumer with docs-model's pure `applyOps`; `changedBlockIds` identify the
 * blocks the staged-region renderer replaces inline.
 */
export interface DocEditProposal {
	transactionId: string;
	/** Normalized bundle path; absent means the open/session document. */
	docPath?: string;
	alias: string;
	summary: string;
	ops: DocOp[];
	changedBlockIds: string[];
	baseHash: string;
}

/**
 * THE props contract between the lab and a session container. Ordering
 * discipline, enforced by the lab's buttons (disabled + tooltip reason,
 * never an error after click):
 *
 * - `proposals` is the STAGING ORDER. Legacy alias-only Accept is enabled only
 *   on the first staged proposal; transaction-targeted Accept may select any
 *   staged proposal.
 * - Legacy alias-only Reject is enabled only on the LAST staged proposal;
 *   transaction-targeted Reject may select any staged proposal.
 * - Undo is enabled only on the request named by `undoableAlias` (the most
 *   recently applied change).
 * - While any proposal is staged the lab blocks manual editing of the blocks
 *   it touches (their regions are replaced by the inline staged review).
 */
export interface DocEditSession {
	requests: DocEditRequest[];
	/** Staged proposals in staging order (accept front-to-back). */
	proposals: DocEditProposal[];
	/** Alias of the most recently APPLIED request — the only undoable one. */
	undoableAlias?: string;
	/** File a request from an inline or document-level composer. */
	onFileRequest?: (filing: DocRequestFiling) => void | Promise<void>;
	/** Accept a request, optionally targeting one staged proposal by transaction id. */
	onAccept?: (alias: string, transactionId?: string) => void | Promise<void>;
	/** Reject a request, optionally targeting one staged proposal by transaction id. */
	onReject?: (alias: string, note?: string, transactionId?: string) => void | Promise<void>;
	/** Files the note as revision feedback instead of closing the loop — in a live session the agent reruns and supersedes the staged proposal. */
	onRejectWithFeedback?: (alias: string, note: string, transactionId?: string) => void | Promise<void>;
	onUndo?: (alias: string) => void | Promise<void>;
	onAcceptAll?: () => void | Promise<void>;
	onDiscardDraft?: () => void | Promise<void>;
	onReplyToRequest?: (alias: string, body: string) => void | Promise<void>;
	/** Dismiss a queued note before any run consumes it. */
	onDismissRequest?: (requestId: string) => void | Promise<void>;
}

/* ------------------------------------------------------------------ */
/* Ordering discipline                                                 */
/* ------------------------------------------------------------------ */

/** Why this proposal's Accept is disabled, or null when it may accept. */
export function acceptDisabledReason(
	proposals: readonly DocEditProposal[],
	alias: string,
	transactionId?: string,
): string | null {
	if (transactionId && proposals.some((proposal) => proposal.transactionId === transactionId)) {
		return null;
	}
	const index = proposals.findIndex((proposal) => proposal.alias === alias);
	if (index <= 0) return null;
	return `Accept ${proposals[0]!.alias} first — accepts apply in staging order.`;
}

/** Why this proposal's Reject is disabled, or null when it may reject. */
export function rejectDisabledReason(
	proposals: readonly DocEditProposal[],
	alias: string,
	transactionId?: string,
): string | null {
	if (transactionId && proposals.some((proposal) => proposal.transactionId === transactionId)) {
		return null;
	}
	const index = proposals.findIndex((proposal) => proposal.alias === alias);
	if (index === -1 || index === proposals.length - 1) return null;
	return `Only the latest staged proposal (${proposals[proposals.length - 1]!.alias}) can be rejected.`;
}

/** Why this applied request's Undo is disabled, or null when it may undo. */
export function undoDisabledReason(
	session: Pick<DocEditSession, "undoableAlias">,
	alias: string,
): string | null {
	if (session.undoableAlias === alias) return null;
	return session.undoableAlias
		? `Undo ${session.undoableAlias} first — only the most recent applied change can be undone.`
		: "Nothing to undo.";
}

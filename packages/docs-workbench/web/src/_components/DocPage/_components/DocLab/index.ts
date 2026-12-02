import type { Html } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import {
	ChangeSetCard,
	GlassPanel,
	PanelQueue,
	type DocChangeSetView,
	type DocEditTarget,
} from "@codecaine-ai/docs-viewer/lab";
import { SparklesIcon } from "../../../../../../../docs-viewer/src/effect-ui/icons";
import { PlainIcon } from "../../../../_lib/icons";
import { requestQueueFor, type DocLabSession } from "../../lab/lab-session";
import { labelForTarget } from "./target-label";

/** The page's messages for what the lab panel asks. */
type DocLabMessages<M> = {
	readonly focusTarget: (target: DocEditTarget) => M;
	readonly fileGlobal: (body: string) => M;
	readonly reply: (alias: string, body: string) => M;
	readonly dismiss: (requestId: string) => M;
	readonly undo: (alias: string) => M;
	readonly panelWidth: (width: number) => M;
	readonly acceptChangeset: (id: string) => M;
	readonly rejectChangeset: (id: string) => M;
	readonly undoChangeset: (id: string) => M;
	readonly openDoc: (docPath: string) => M;
};

export type DocLabOptions<M> = {
	readonly hidden: boolean;
	readonly doc: DocDocument;
	/** Normalized bundle path of the document open in the workbench. */
	readonly openDocPath?: string | undefined;
	readonly session: DocLabSession;
	/** Alias of the most recently applied request: the only undoable one. */
	readonly undoableAlias?: string | undefined;
	readonly changesets: ReadonlyArray<DocChangeSetView>;
	readonly changesetBusy: Readonly<Record<string, "accepting" | "rejecting" | "undoing">>;
	readonly changesetErrors: Readonly<Record<string, string>>;
	readonly requestErrors: Readonly<Record<string, string>>;
	readonly proposalsError: string | null;
	readonly annotationsError?: string | null | undefined;
	readonly on: DocLabMessages<M>;
};

// One labeller per document and open path: PanelQueue compares it by identity.
let lastLabeller: { doc: DocDocument; openDocPath: string | undefined; label: (target: DocEditTarget) => string } | null = null;
const labellerFor = (doc: DocDocument, openDocPath: string | undefined) => {
	if (lastLabeller === null || lastLabeller.doc !== doc || lastLabeller.openDocPath !== openDocPath) {
		lastLabeller = { doc, openDocPath, label: (target) => labelForTarget(doc, target, openDocPath) };
	}
	return lastLabeller.label;
};

const ERROR_CLASS = "px-1.5 py-1 text-ui-xs text-destructive";

/**
 * The floating docs lab: the glass panel with the AI tab's chat queue, the
 * page's change-set cards, and its errors. A plain composition: every write
 * and refresh is the page's (DocPage).
 */
export const DocLab = <M>(h: Html.H<M>, options: DocLabOptions<M>) => {
	const { session, on, openDocPath } = options;
	const requestErrors = Object.entries(options.requestErrors);
	return GlassPanel(h, {
		key: "doc-lab",
		props: { hidden: options.hidden, tab: "ai", customHeader: true },
		onEmit: (event) => (event._tag === "ChangedWidth" ? on.panelWidth(event.width) : undefined),
		slots: {
			header: [
				h.div.class("flex items-center gap-2 px-3 py-2 text-ui-xs font-medium").children(
					PlainIcon(SparklesIcon(h, { size: 14, "aria-hidden": "true" })),
					"AI",
				),
			],
			// Chat shape (mirrors prompt-kit's AI tab): PanelQueue owns the whole tab.
			// Threads and errors ride INSIDE its scrolling transcript so the composer dock stays bottommost.
			children: [
				h.div.class("flex h-full min-h-0 flex-col").children(
					PanelQueue(h, {
						props: {
							queue: requestQueueFor({ requests: session.requests, staged: session.staged }),
							labelForTarget: labellerFor(options.doc, openDocPath),
							...(options.undoableAlias !== undefined ? { undoableAlias: options.undoableAlias } : {}),
							canFileGlobal: true,
							canReply: true,
							canDismiss: true,
							canUndo: true,
						},
						onEmit: (event) => {
							switch (event._tag) {
								case "RequestedFileGlobal":
									return on.fileGlobal(event.body);
								case "RequestedFocusTarget":
									return on.focusTarget(event.target);
								case "RequestedReply":
									return on.reply(event.alias, event.body);
								case "RequestedDismiss":
									return on.dismiss(event.requestId);
								case "RequestedUndo":
									return on.undo(event.alias);
								case "RequestedHoverTarget":
									return undefined;
							}
						},
						slots: {
							children: [
								...options.changesets.map((changeset) =>
									ChangeSetCard(h, {
										changeset,
										openDocPath,
										busy: options.changesetBusy[changeset.id] ?? null,
										error: options.changesetErrors[changeset.id] ?? null,
										onAccept: on.acceptChangeset(changeset.id),
										onReject: on.rejectChangeset(changeset.id),
										onUndo: on.undoChangeset(changeset.id),
										onOpenDoc: on.openDoc,
									}).key(changeset.id)
								),
								options.proposalsError
									? h.p.key("proposals-error").attr("data-docs-lab-proposals-error", "").class(ERROR_CLASS).children(options.proposalsError)
									: null,
								options.annotationsError
									? h.p.key("annotations-error").attr("data-docs-lab-annotations-error", "").class(ERROR_CLASS).children(options.annotationsError)
									: null,
								...requestErrors.map(([alias, message]) =>
									h.p.key(`request-error:${alias}`).attr("data-docs-lab-request-error", alias).class(ERROR_CLASS).children(`${alias}: ${message}`)
								),
							],
						},
					}),
				),
			],
		},
	});
};

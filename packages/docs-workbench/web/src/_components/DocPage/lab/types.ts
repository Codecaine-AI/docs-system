import type { RefObject } from "react";
import type { AnnotationsDocument } from "@codecaine-ai/docs-model/annotations-schema";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import type { DocChangeSetView, DocEditRequest, DocEditSession } from "@codecaine-ai/docs-viewer/lab";
import type { DocProposal } from "../../../data/api";
import type { useDocLabRemoteState } from "./useDocLabRemoteState";
import type { deriveStagedProposals } from "./doc-lab-projection";

export interface UseDocLabSessionOptions {
	path: string;
	/** Whether this visit still owns the page UI after a write completes. */
	isCurrent?: () => boolean;
	doc: DocDocument | null;
	docHash: string | null;
	annotations: AnnotationsDocument | null;
	annotationsHash: string | null;
	/** Refetch the bundle (doc + annotations + hashes) from the server. */
	refreshBundle: (options?: { keepDraft?: boolean }) => void | Promise<void>;
	/** Fired after a successful accept with the server's post-accept doc + hash. */
	onDocApplied?: (doc: DocDocument, hash: string) => void;
	/** Serve-mode gate; static exports do not call proposal/write routes. */
	enabled?: boolean;
}

export interface DocLabSessionResult {
	session: DocEditSession;
	staleProposals: (DocProposal & { stale: boolean })[];
	requestErrors: Record<string, string>;
	proposalsError: string | null;
	changesets: DocChangeSetView[];
	changesetBusy: Record<string, "accepting" | "rejecting" | "undoing">;
	changesetErrors: Record<string, string>;
	refetchProposals: () => Promise<void>;
	refetchChangesets: () => Promise<void>;
	acceptChangeset: (id: string) => Promise<void>;
	rejectChangeset: (id: string) => Promise<void>;
	undoChangeset: (id: string) => Promise<void>;
}

export type UndoableAccept = { alias: string; patchId: string };

export type DocLabActionContext = ReturnType<typeof useDocLabRemoteState> & {
	isCurrent?: UseDocLabSessionOptions["isCurrent"];
	refreshBundle: UseDocLabSessionOptions["refreshBundle"];
	onDocApplied?: UseDocLabSessionOptions["onDocApplied"];
	path: string;
	doc: DocDocument | null;
	requestsRef: RefObject<DocEditRequest[]>;
	stagedRef: RefObject<ReturnType<typeof deriveStagedProposals>>;
	clearAliasError: (alias: string) => void;
	setAliasError: (alias: string, message: string) => void;
};

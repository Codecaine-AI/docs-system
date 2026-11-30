import { useCallback } from "react";
import { rejectProposal, addAnnotationReply, undoPatch } from "../../../data/api";
import { errorMessage } from "./error-message";
import type { DocLabActionContext } from "./types";

export function useDocLabReviewActions(context: DocLabActionContext) {
	const { path, isCurrent, requestsRef, stagedRef, clearAliasError, setAliasError, proposalsRef, proposalsHashRef, annotationsHashRef, docHashRef, refreshBundle, refetchProposals, setProposals, undoable, setUndoable } = context;
	const onRejectWithFeedback = useCallback(async (alias: string, note: string, reviewedTransactionId?: string) => {
		if (isCurrent?.() === false) return;
		const request = requestsRef.current.find((row) => row.alias === alias);
		if (!request?.annotationId) {
			setAliasError(alias, `Request ${alias} has no annotation.`);
			return;
		}
		const annotationId = request.annotationId;
		try {
			const stagedProposal = stagedRef.current.find((proposal) => proposal.alias === alias);
			const rawProposal = proposalsRef.current.find((proposal) => {
				if (proposal.id === stagedProposal?.transactionId || proposal.alias === alias) {
					return true;
				}
				if (!proposal.annotationId) return false;
				return requestsRef.current.some(
					(row) => row.annotationId === proposal.annotationId && row.alias === alias,
				);
			});
			const transactionId = reviewedTransactionId ?? stagedProposal?.transactionId ?? rawProposal?.id;
			if (!transactionId) return;
			const originHash = annotationsHashRef.current;
			const response = await rejectProposal(path, transactionId, { resolveAnnotation: false });
			// Finish the originating request with its own precondition after navigation.
			const expectedHash = isCurrent?.() === false ? originHash : annotationsHashRef.current;
			await addAnnotationReply(path, annotationId, note, expectedHash);
			if (isCurrent?.() === false) return;
			proposalsHashRef.current = response.hash;
			setProposals(response.proposals.map((proposal) => ({
				...proposal,
				stale: proposal.status === "staged" && proposal.baseHash !== docHashRef.current,
			})));
			clearAliasError(alias);
			await refreshBundle();
			await refetchProposals();
		} catch (error) {
			if (isCurrent?.() !== false) setAliasError(alias, errorMessage(error));
		}
	}, [path, isCurrent, clearAliasError, setAliasError, refreshBundle, refetchProposals]);

	const onUndo = useCallback(async (alias: string) => {
		if (isCurrent?.() === false || !undoable || undoable.alias !== alias) return;
		try {
			const result = await undoPatch(undoable.patchId);
			if (isCurrent?.() === false) return;
			if (!result.ok) {
				if (result.alreadyUndone) setUndoable(null);
				setAliasError(alias, result.detail);
				await refreshBundle();
				await refetchProposals();
				return;
			}
			setUndoable(null);
			clearAliasError(alias);
			await refreshBundle();
			await refetchProposals();
		} catch (error) {
			if (isCurrent?.() !== false) setAliasError(alias, errorMessage(error));
		}
	}, [undoable, isCurrent, clearAliasError, setAliasError, refreshBundle, refetchProposals]);

	return { onRejectWithFeedback, onUndo };
}

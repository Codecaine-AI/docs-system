import { useCallback } from "react";
import { ApiError, rejectProposal, undoPatch } from "../../../data/api";
import { errorMessage } from "./error-message";
import type { DocLabActionContext } from "./types";

export function useDocLabReviewActions(context: DocLabActionContext) {
	const { path, isCurrent, requestsRef, stagedRef, clearAliasError, setAliasError, proposalsRef, proposalsHashRef, annotationsHashRef, docHashRef, refreshBundle, refetchProposals, setProposals, undoable, setUndoable } = context;
	const onRejectWithFeedback = useCallback(async (alias: string, note: string, reviewedTransactionId?: string) => {
		if (isCurrent?.() === false) return false;
		const request = requestsRef.current.find((row) => row.alias === alias);
		if (!request?.annotationId) {
			setAliasError(alias, `Request ${alias} has no annotation.`);
			return false;
		}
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
			if (!transactionId) return false;
			const response = await rejectProposal(path, transactionId, {
				feedback: { body: note, expectedHash: annotationsHashRef.current },
			});
			if (isCurrent?.() === false) return true;
			proposalsHashRef.current = response.hash;
			setProposals(response.proposals.map((proposal) => ({
				...proposal,
				stale: proposal.status === "staged" && proposal.baseHash !== docHashRef.current,
			})));
			clearAliasError(alias);
			await refreshBundle({ keepDraft: true });
			await refetchProposals();
			return true;
		} catch (error) {
			if (isCurrent?.() === false) return false;
			setAliasError(alias, errorMessage(error));
			if (error instanceof ApiError && error.status === 409) {
				await refreshBundle({ keepDraft: true });
			}
			return false;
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

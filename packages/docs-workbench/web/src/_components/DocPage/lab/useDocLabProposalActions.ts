import { useCallback } from "react";
import { ApiError, acceptProposal, rejectProposal } from "../../../data/api";
import { errorMessage } from "./error-message";
import type { DocLabActionContext } from "./types";

export function useDocLabProposalActions(context: DocLabActionContext) {
	const { path, isCurrent, requestsRef, stagedRef, clearAliasError, setAliasError, proposalsRef, proposalsHashRef, docHashRef, refreshBundle, onDocApplied, refetchProposals, setProposals, setUndoable } = context;
	const onAccept = useCallback(async (alias: string, transactionId?: string) => {
		if (isCurrent?.() === false) return;
		const stagedProposal = transactionId
			? stagedRef.current.find((proposal) => proposal.transactionId === transactionId)
			: stagedRef.current.find((proposal) => proposal.alias === alias);
		if (!stagedProposal) return;
		try {
			const response = await acceptProposal(
				path,
				stagedProposal.transactionId,
				proposalsHashRef.current ?? undefined,
			);
			if (isCurrent?.() === false) return;
			proposalsHashRef.current = response.hash;
			setProposals(response.proposals.map((proposal) => ({
				...proposal,
				stale: proposal.status === "staged" && proposal.baseHash !== response.doc_hash,
			})));
			setUndoable({ alias, patchId: response.patch_id });
			clearAliasError(alias);
			onDocApplied?.(response.doc, response.doc_hash);
			await refreshBundle();
			if (isCurrent?.() === false) return;
			await refetchProposals();
		} catch (error) {
			if (isCurrent?.() === false) return;
			if (error instanceof ApiError && error.status === 409 && error.message === "stale-proposal") {
				setAliasError(alias, "Proposal is stale — the document changed underneath it.");
				await refetchProposals();
				return;
			}
			setAliasError(alias, errorMessage(error));
		}
	}, [path, isCurrent, clearAliasError, setAliasError, onDocApplied, refreshBundle, refetchProposals]);

	const onReject = useCallback(async (alias: string, note?: string, transactionId?: string) => {
		if (isCurrent?.() === false) return;
		const stagedProposal = transactionId
			? stagedRef.current.find((proposal) => proposal.transactionId === transactionId)
			: stagedRef.current.find((proposal) => proposal.alias === alias);
		const rawProposal = proposalsRef.current.find((proposal) => {
			if (proposal.id === stagedProposal?.transactionId || proposal.alias === alias) {
				return true;
			}
			if (!proposal.annotationId) return false;
			return requestsRef.current.some(
				(request) =>
					request.annotationId === proposal.annotationId && request.alias === alias,
			);
		});
		const proposalId = transactionId ?? stagedProposal?.transactionId ?? rawProposal?.id;
		if (!proposalId) return;
		try {
			const response = await rejectProposal(path, proposalId);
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

	return { onAccept, onReject };
}

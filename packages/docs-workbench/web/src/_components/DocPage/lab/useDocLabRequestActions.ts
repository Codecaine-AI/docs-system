import { useCallback } from "react";
import type { AnnotationTarget } from "@codecaine-ai/docs-model/annotations-schema";
import type { DocEditSession } from "@codecaine-ai/docs-viewer/lab";
import { addAnnotation, addAnnotationReply, resolveAnnotation } from "../../../data/api";
import { errorMessage } from "./error-message";
import type { DocLabActionContext } from "./types";

export function useDocLabRequestActions(context: DocLabActionContext) {
	const { path, isCurrent, doc, requestsRef, clearAliasError, setAliasError, annotationsHashRef, refreshBundle, refetchProposals } = context;
	const onFileRequest = useCallback(async (filing: Parameters<NonNullable<DocEditSession["onFileRequest"]>>[0]) => {
		if (isCurrent?.() === false) return;
		const target: AnnotationTarget = filing.target.kind === "doc"
			? (() => {
				if (!doc?.root) {
					throw new Error("Cannot file a document-level request without a loaded document.");
				}
				return { kind: "block", blockId: doc.root } as const;
			})()
			: filing.target.kind === "block"
				? { kind: "block", blockId: filing.target.blockId }
				: { ...filing.target };
		try {
			await addAnnotation(path, {
				target,
				body: filing.body,
				intent: "agent-request",
				author: "you",
				expectedHash: annotationsHashRef.current,
			});
			if (isCurrent?.() === false) return;
			await refreshBundle();
			await refetchProposals();
		} catch (error) {
			if (isCurrent?.() !== false) {
				await refreshBundle();
				void refetchProposals();
			}
			throw error;
		}
	}, [path, isCurrent, doc?.root, refreshBundle, refetchProposals]);

	const onReplyToRequest = useCallback(async (alias: string, body: string) => {
		if (isCurrent?.() === false) return;
		const request = requestsRef.current.find((row) => row.alias === alias);
		if (!request?.annotationId) throw new Error(`Request ${alias} has no annotation.`);
		try {
			await addAnnotationReply(path, request.annotationId, body, annotationsHashRef.current);
			if (isCurrent?.() === false) return;
			await refreshBundle();
			await refetchProposals();
		} catch (error) {
			if (isCurrent?.() !== false) {
				await refreshBundle();
				void refetchProposals();
			}
			throw error;
		}
	}, [path, isCurrent, refreshBundle, refetchProposals]);

	const onDismissRequest = useCallback(async (requestId: string) => {
		if (isCurrent?.() === false) return;
		const request = requestsRef.current.find((row) => row.id === requestId);
		if (!request?.annotationId) return;
		const { alias, annotationId } = request;
		try {
			await resolveAnnotation(path, annotationId, undefined, "Dismissed from the queue.");
			if (isCurrent?.() === false) return;
			clearAliasError(alias);
			await refreshBundle();
			await refetchProposals();
		} catch (error) {
			if (isCurrent?.() !== false) setAliasError(alias, errorMessage(error));
		}
	}, [path, isCurrent, clearAliasError, setAliasError, refreshBundle, refetchProposals]);

	return { onFileRequest, onReplyToRequest, onDismissRequest };
}

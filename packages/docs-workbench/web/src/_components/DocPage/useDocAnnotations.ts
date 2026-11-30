import type { Dispatch, SetStateAction, RefObject } from "react";
import { useCallback, useRef } from "react";
import type { AnnotationTarget, AnnotationIntent, AnnotationsDocument } from "@codecaine-ai/docs-model/annotations-schema";
import { addAnnotation } from "../../data/api";
import { ANNOTATION_AUTHOR } from "./constants";

export function useDocAnnotations({
  path,
  annotationsHash,
  fetchBundleRef,
  setAnnotations,
  setAnnotationsHash,
  setPaneError,
}: {
  path: string;
  annotationsHash: string | null;
  fetchBundleRef: RefObject<(options?: { showLoading?: boolean }) => Promise<void>>;
  setAnnotations: Dispatch<SetStateAction<AnnotationsDocument | null>>;
  setAnnotationsHash: Dispatch<SetStateAction<string | null>>;
  setPaneError: Dispatch<SetStateAction<string | null>>;
}) {
  // ---------------------------------------------------------------------
  // Annotations
  // ---------------------------------------------------------------------

  const annotationsHashRef = useRef(annotationsHash);
  annotationsHashRef.current = annotationsHash;

  const handleAddAnnotation = useCallback(
    async (input: { target: AnnotationTarget; body: string; intent: AnnotationIntent }) => {
      try {
        const response = await addAnnotation(path, {
          ...input,
          author: ANNOTATION_AUTHOR,
          expectedHash: annotationsHashRef.current,
        });
        setAnnotations(response.annotations);
        setAnnotationsHash(response.hash);
        setPaneError(null);
      } catch (annotationError) {
        // Refresh so a retry runs against the current hash, then surface the
        // failure in Plannotator's composer (it catches and displays).
        void fetchBundleRef.current();
        throw annotationError;
      }
    },
    [path],
  );

  return { handleAddAnnotation };
}

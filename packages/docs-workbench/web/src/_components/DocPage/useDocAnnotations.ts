import type { Dispatch, SetStateAction } from "react";
import { useCallback, useRef } from "react";
import type { AnnotationTarget, AnnotationIntent, AnnotationsDocument } from "@codecaine-ai/docs-model/annotations-schema";
import { addAnnotation } from "../../data/api";
import { ANNOTATION_AUTHOR } from "./constants";

export function useDocAnnotations({
  path,
  annotationsHash,
  isCurrent,
  fetchBundle,
  setAnnotations,
  setAnnotationsHash,
  setPaneError,
}: {
  path: string;
  annotationsHash: string | null;
  isCurrent: () => boolean;
  fetchBundle: () => Promise<void>;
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
      if (!isCurrent()) return;
      try {
        const response = await addAnnotation(path, {
          ...input,
          author: ANNOTATION_AUTHOR,
          expectedHash: annotationsHashRef.current,
        });
        if (!isCurrent()) return;
        setAnnotations(response.annotations);
        setAnnotationsHash(response.hash);
        setPaneError(null);
      } catch (annotationError) {
        // Refresh so a retry runs against the current hash, then surface the
        // failure in the composer.
        void fetchBundle();
        throw annotationError;
      }
    },
    [path, isCurrent, fetchBundle],
  );

  return { handleAddAnnotation };
}

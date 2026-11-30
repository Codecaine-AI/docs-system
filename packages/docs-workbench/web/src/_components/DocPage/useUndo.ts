import type { Dispatch, SetStateAction } from "react";
import { useCallback, useEffect } from "react";
import { undoPatch } from "../../data/api";

export function useUndo({
  lastPatch,
  isUndoing,
  undoNotice,
  flash,
  isCurrent,
  fetchBundle,
  setIsUndoing,
  setUndoNotice,
  setLastPatch
}: {
  lastPatch: { patchId: string; changedIds: string[] } | null;
  isUndoing: boolean;
  undoNotice: string | null;
  flash: (ids: string[]) => void;
  isCurrent: () => boolean;
  fetchBundle: () => Promise<void>;
  setIsUndoing: Dispatch<SetStateAction<boolean>>;
  setUndoNotice: Dispatch<SetStateAction<string | null>>;
  setLastPatch: Dispatch<SetStateAction<{ patchId: string; changedIds: string[] } | null>>;
}) {
  // ---------------------------------------------------------------------
  // Undo
  // ---------------------------------------------------------------------

  const handleUndo = useCallback(async () => {
    if (!isCurrent() || !lastPatch || isUndoing) return;
    setIsUndoing(true);
    setUndoNotice(null);
    try {
      const result = await undoPatch(lastPatch.patchId);
      if (!isCurrent()) return;
      if (result.ok) {
        setUndoNotice("Undo applied.");
        flash(lastPatch.changedIds);
        void fetchBundle();
      } else {
        setUndoNotice(result.alreadyUndone ? "Already undone." : result.detail);
      }
    } finally {
      // Single-use either way: success consumed it, 404 means it was
      // already consumed, other failures keep the server authoritative.
      if (isCurrent()) {
        setLastPatch((current) => current?.patchId === lastPatch.patchId ? null : current);
        setIsUndoing(false);
      }
    }
  }, [lastPatch, isUndoing, flash, isCurrent, fetchBundle]);

  useEffect(() => {
    if (!undoNotice) return;
    const timer = setTimeout(() => setUndoNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [undoNotice]);

  return { handleUndo };
}

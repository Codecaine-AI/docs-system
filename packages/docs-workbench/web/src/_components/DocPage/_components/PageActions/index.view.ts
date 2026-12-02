// generated from web/src/_components/DocPage/_components/PageActions/index.tsx@40ce4d5ce62781e84be2ea25261e6fff3720e05d895c0dedddb5b36b777e7b79
// Rules V-VIEW, V-ATTR, V-EVENT, V-CHILD and V-LIST. Do not edit: fix the rule instead.

import type { Html } from "@effect/ui/html"
import { Icon } from "#components/Icon"
import type { DocEditorSaveState } from "@codecaine-ai/docs-viewer/editor/doc-editor"
import type { WorkbenchMode } from "../../types"

// A React child as an Effect UI child: a number is text, a boolean renders nothing, and nested lists are flattened.
type ViewFlat<T> = T extends ReadonlyArray<infer U> ? ViewFlat<U> : T
type ViewChild<T> = T extends number ? string : T extends boolean ? undefined : T extends ReadonlyArray<infer U> ? Array<ViewFlat<ViewChild<U>>> : T
const viewChild = <T>(value: T): ViewChild<T> =>
  (Array.isArray(value)
    ? value.flat(Infinity).map(viewChild)
    : typeof value === "number"
    ? String(value)
    : typeof value === "boolean"
    ? undefined
    : value) as ViewChild<T>

// A React attribute value: null, undefined and booleans leave the attribute out.
const viewAttr = (value: unknown): string | undefined =>
  value === null || value === undefined || typeof value === "boolean" ? undefined : String(value)

// A React aria-, data- or booleanish value: booleans render as "true" and "false".
const viewAria = (value: unknown): string | undefined => (value === null || value === undefined ? undefined : String(value))

export type PageActionsProps<M> = {
 mode: WorkbenchMode; saveState: DocEditorSaveState; undoNotice: string | null;
 lastPatch: { patchId: string; changedIds: string[] } | null; isUndoing: boolean;
 handleUndo: () => Promise<void>; labPanelHidden: boolean; sidePeekOpen: boolean;
 labPanelVisible: boolean; handleModeChange: (next: WorkbenchMode) => M;
};

export const PageActions = <M>(h: Html.H<M>, { mode, saveState, undoNotice, lastPatch, isUndoing, handleUndo, labPanelHidden, sidePeekOpen, labPanelVisible, handleModeChange }: PageActionsProps<M>) => {
  return (
          [viewChild(mode === "edit" && (
              h.span.attr("data-docs-save-state", viewAria(saveState)).class("whitespace-nowrap text-ui-xs text-muted-foreground").attr("aria-live", "polite").children(viewChild(saveState === "saving"
                  ? "Saving…"
                  : saveState === "saved"
                    ? "Saved"
                    : "Not saved"))
            )), viewChild(undoNotice && (
              h.span.attr("data-docs-undo-notice", "").class("whitespace-nowrap text-ui-xs text-muted-foreground").children(viewChild(undoNotice))
            )), viewChild(lastPatch && (
              h.button.attr("type", "button").attr("data-docs-undo", "").disabled(Boolean(isUndoing)).on("click", () => void handleUndo()).class("ds-shell-button").children(Icon(h, "undo-2", { class: "size-6" }), viewChild(isUndoing ? "Undoing..." : "Undo last save"))
            )), h.button.attr("type", "button").attr("data-docs-lab-toggle", "").attr("aria-label", viewAria(labPanelHidden ? "Show AI panel" : "Hide AI panel") as Html.Attributes["aria-label"]).attr("title", viewAttr(sidePeekOpen ? "Close the document preview to use the AI panel" : labPanelHidden ? "Show AI panel" : "Hide AI panel")).attr("aria-expanded", viewAria(labPanelVisible) as Html.Attributes["aria-expanded"]).attr("aria-pressed", viewAria(labPanelVisible) as Html.Attributes["aria-pressed"]).disabled(Boolean(sidePeekOpen)).on("click", () => handleModeChange(labPanelHidden ? "annotate" : "edit")).class("ds-shell-icon-button").children(Icon(h, "sparkles", { class: "size-6" }))].flat()
 );
}

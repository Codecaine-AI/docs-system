import { cssEscape } from "../../dom";

/**
 * Sets `data-docs-changed` on the block and canvas-object elements of `ids`
 * inside `container`, and returns the function that removes the marks. The
 * editor's contenteditable is skipped: ProseMirror owns that DOM and strips
 * foreign attributes (its DOM observer treats them as drift), so the editor
 * draws its own flash from `changedBlockIds` as a decoration.
 */
export function markChangedTargets(container: HTMLElement, ids: ReadonlyArray<string>): () => void {
  const marked: Element[] = [];
  for (const id of ids) {
    const matches = container.querySelectorAll(`[data-block-id="${cssEscape(id)}"], [data-canvas-object-id="${cssEscape(id)}"]`);
    for (const element of matches) {
      if (element.closest('[data-doc-editor="true"]')) continue;
      element.setAttribute("data-docs-changed", "true");
      marked.push(element);
    }
  }
  return () => {
    for (const element of marked) element.removeAttribute("data-docs-changed");
  };
}

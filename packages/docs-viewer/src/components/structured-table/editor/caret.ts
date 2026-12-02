/**
 * Best-effort caret placement at the end of a contenteditable island's text.
 * The fallback of focusCellElement (EditableCell.ts) for an element with no
 * mini editor: after focus lands on it, the caret must land somewhere sane,
 * and end-of-text is it.
 */
export function placeCaretAtEnd(element: HTMLElement) {
  const view = element.ownerDocument.defaultView;
  const selection = view?.getSelection?.();
  if (!selection) return;
  try {
    const range = element.ownerDocument.createRange();
    range.selectNodeContents(element);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  } catch {
    // Caret placement is best-effort; focus alone is enough.
  }
}

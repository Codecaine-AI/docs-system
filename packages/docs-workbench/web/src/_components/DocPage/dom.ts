export function cssEscape(value: string): string {
  return typeof CSS !== "undefined" && typeof CSS.escape === "function"
    ? CSS.escape(value)
    : value.replace(/"/g, '\\"');
}

// Both annotation handlers can run before a viewer's document listener.
export function viewerOwnsEscape(): boolean {
  return typeof document !== "undefined" && document.querySelector("[data-docs-viewer]") !== null;
}

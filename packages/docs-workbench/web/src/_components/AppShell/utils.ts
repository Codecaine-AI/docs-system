/** Mod+\ (⌘\ or Ctrl+\). Alt or Shift held means a different shortcut. */
export function isToggleShortcut(key: {
  readonly key: string;
  readonly code: string;
  readonly meta: boolean;
  readonly ctrl: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
}): boolean {
  return (key.meta || key.ctrl) && !key.alt && !key.shift && (key.key === "\\" || key.code === "Backslash");
}

/** Shortcut text for tooltips: ⌘\ on Apple platforms, Ctrl+\ elsewhere. */
export function shortcutLabel(userAgent: string): string {
  return /Mac|iPhone|iPad/.test(userAgent) ? "⌘\\" : "Ctrl+\\";
}

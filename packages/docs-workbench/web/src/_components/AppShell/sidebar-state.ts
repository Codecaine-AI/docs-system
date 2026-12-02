import { NARROW_VIEWPORT_QUERY } from "./constants";

type StoredState = "collapsed" | "expanded";

/**
 * The sidebar's first state: the stored choice, then `defaultCollapsed`, then
 * the viewport (collapsed at 800px or less). Read before the first paint, so
 * no width transition plays on load. `storageKey: null` reads nothing (a
 * static export).
 */
export function readInitialCollapsed(storageKey: string | null, defaultCollapsed?: boolean): boolean {
  if (typeof window === "undefined") return defaultCollapsed ?? false;
  const stored = readStored(storageKey);
  if (stored) return stored === "collapsed";
  if (defaultCollapsed !== undefined) return defaultCollapsed;
  return typeof window.matchMedia === "function" && window.matchMedia(NARROW_VIEWPORT_QUERY).matches;
}

function readStored(storageKey: string | null): StoredState | null {
  if (storageKey === null) return null;
  try {
    const value = window.localStorage.getItem(storageKey);
    return value === "collapsed" || value === "expanded" ? value : null;
  } catch {
    return null; // Storage is blocked (privacy settings, sandboxed iframe).
  }
}

/** Stores an explicit choice. Only explicit choices are stored, so the viewport default stays live. */
export function writeCollapsed(storageKey: string | null, collapsed: boolean): void {
  if (storageKey === null) return;
  try {
    window.localStorage.setItem(storageKey, collapsed ? "collapsed" : "expanded");
  } catch {
    // Blocked or full: the choice lasts until the page reloads.
  }
}

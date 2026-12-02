import { centralProjectId, isGlobalThemeActive, projectStorage, themeStorage } from "../data/project-storage";
import { GLOBAL_THEME_ID } from "../data/api";
import { readInitialCollapsed } from "../_components/AppShell/sidebar-state";
import { shortcutLabel } from "../_components/AppShell/utils";
import { SIDEBAR_STORAGE_KEY } from "../_components/RouterShell/constants";
import { STYLE_RAIL_COLLAPSE_KEY, THEME_FOLDER_KEY, THEME_STORAGE_KEY } from "./constants";
import { readHashPath } from "./hash-route";
import { loadStyleRailSettings } from "./style-rail-storage";
import type { StyleRailSettings } from "../shared/style-rail-settings";

/** What the shell reads from the page before its first paint: App's seed props. */
export type AppBoot = {
  readonly isStatic: boolean;
  /** The page sits under a central-service project path (`/projects/<id>/docs/`). */
  readonly centralProject: boolean;
  readonly initialPath: string | null;
  /**
   * Light/dark and the rail settings are part of the theme's look, so their
   * instant cache follows the theme: origin-wide under the shared global
   * theme (themeStorage), per-project otherwise.
   */
  readonly initialDark: boolean;
  readonly initialStyleSettings: StyleRailSettings;
  readonly initialThemeId: string;
  readonly initialStyleOpen: boolean;
  readonly initialSidebarCollapsed: boolean;
  /** ⌘\ on Apple platforms, Ctrl+\ elsewhere. */
  readonly sidebarShortcut: string;
};

/**
 * Whether the Style inspector starts open. The stored choice keeps the old
 * rail's key and values ("true" = collapsed). It opens on load only where the
 * old rail used to show (1024px and up), when stored open or with no stored
 * choice. Below 1024px it opens only on an explicit click: at 801–1023px it
 * would squeeze the page, and at 800px and below it covers it (rule 13).
 */
function initialStyleOpen(): boolean {
  if (typeof window.matchMedia !== "function") return false;
  if (!window.matchMedia("(min-width: 1024px)").matches) return false;
  return projectStorage.getItem(STYLE_RAIL_COLLAPSE_KEY) !== "true";
}

/** Reads the seed props. Call it once, right before mounting App. */
export function readAppBoot(isStatic: boolean): AppBoot {
  return {
    isStatic,
    centralProject: centralProjectId() !== null,
    initialPath: readHashPath(),
    initialDark: themeStorage.getItem(THEME_STORAGE_KEY) === "dark",
    initialStyleSettings: loadStyleRailSettings(),
    initialThemeId: isGlobalThemeActive() ? GLOBAL_THEME_ID : projectStorage.getItem(THEME_FOLDER_KEY) ?? "default",
    initialStyleOpen: initialStyleOpen(),
    initialSidebarCollapsed: readInitialCollapsed(isStatic ? null : SIDEBAR_STORAGE_KEY),
    sidebarShortcut: shortcutLabel(navigator.userAgent),
  };
}

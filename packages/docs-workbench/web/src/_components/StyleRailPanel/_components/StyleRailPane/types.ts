import type { StyleRailSettings } from "../../../../shared/style-rail-settings";
import type { CodeThemeControls } from "../../../../shared/useCodeTheme";
import type { ThemePickerEntry } from "../../types";
import type { getStyleRailPaneItem, StyleRailPaneId } from "../../nav";
import type { createPanePatchers } from "./pane-patchers";

/** What the detail pane draws from: the panel's props and its selection. */
export type StyleRailPaneProps = {
  selectedId: StyleRailPaneId;
  activeThemeName: string;
  settings: StyleRailSettings;
  dark: boolean;
  themes: ReadonlyArray<ThemePickerEntry>;
  activeThemeId: string;
  /** The central code theme picker (shared/useCodeTheme.ts). */
  codeTheme: CodeThemeControls;
};

/** What each pane body draws from: the pane props plus the edits, the nav item and its override count. */
export type PaneBodyProps = StyleRailPaneProps & {
  patchers: ReturnType<typeof createPanePatchers>;
  pane: ReturnType<typeof getStyleRailPaneItem>;
  overrideCount: number;
};

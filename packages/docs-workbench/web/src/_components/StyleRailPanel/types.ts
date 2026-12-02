import { Schema } from "effect";
import type { StyleRailSettings } from "../../shared/style-rail-settings";
import { CodeThemeControls } from "../../shared/useCodeTheme";

/** `global` = the host's shared theme, stored outside every repo. */
export const ThemePickerEntry = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  name: Schema.mutableKey(Schema.String),
  source: Schema.mutableKey(Schema.Literals(["builtin", "repo", "global"])),
});
export type ThemePickerEntry = typeof ThemePickerEntry.Type;

/** The rail's settings: normalized JSON, crossing as it is. */
export const StyleRailSettingsData = Schema.declare(
  (value: unknown): value is StyleRailSettings => typeof value === "object" && value !== null,
);

export const StyleRailPanelProps = Schema.Struct({
  settings: StyleRailSettingsData,
  dark: Schema.Boolean,
  /** Theme catalogue: built-ins plus the repo's themes/ folders. */
  themes: Schema.Array(ThemePickerEntry),
  activeThemeId: Schema.String,
  /**
   * Shows the button that promotes the current knobs to the repo BASELINE by
   * writing them into `themes/<id>/theme.json`. False whenever this host may
   * not author the theme — a static export, or a serve that is (or might
   * still be) `--theme-locked`; the server refuses such a write with 403
   * regardless.
   */
  canSaveStyleToRepo: Schema.Boolean,
  /** The save button's text; the shared global theme is not a repo file. */
  saveStyleLabel: Schema.optionalKey(Schema.String),
  /** The central code theme picker (Typography pane). */
  codeTheme: CodeThemeControls,
  /**
   * Bumped when the repo baseline moves without the knobs moving. The
   * override dots and counts read the baseline, so the rail draws again.
   */
  baselineVersion: Schema.Number,
});
export type StyleRailPanelProps = typeof StyleRailPanelProps.Type;

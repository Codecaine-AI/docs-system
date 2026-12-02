import { UiSchema } from "@effect/ui";
import type { Html } from "@effect/ui/html";
import { Schema } from "effect";
import { isStyleRailPaneId, type StyleRailPaneId } from "./nav";
import { StyleRailSettingsData } from "./types";

/** A pane id of the rail's nav. */
export const StyleRailPaneIdData = Schema.declare(
  (value: unknown): value is StyleRailPaneId => isStyleRailPaneId(value),
);

/** A theme file the user imported: its settings, normalized, and its dark flag when it has one. */
const ImportedTheme = Schema.Struct({
  settings: StyleRailSettingsData,
  dark: Schema.NullOr(Schema.Boolean),
});

export const StyleRailPanelMessage = UiSchema.TaggedEnum({
  /** The stored pane selection was read (null: none, or a retired id). */
  CompletedReadSelectedPane: { id: Schema.NullOr(StyleRailPaneIdData) },
  ClickedPane: { id: StyleRailPaneIdData },
  /** A knob, a pane reset or Reset to defaults produced these settings. */
  EditedSettings: { settings: StyleRailSettingsData },
  ToggledDarkMode: { dark: Schema.Boolean },
  ClickedThemePreset: { id: Schema.String },
  ClickedExportTheme: {},
  ChoseThemeFile: { file: Schema.instanceOf(File) },
  /** null: the file is not a theme file, and the current theme stays. */
  CompletedReadThemeFile: { theme: Schema.NullOr(ImportedTheme) },
  ClickedSaveStyleToRepo: {},
  PickedCodeTheme: { id: Schema.String },
  ClickedImportCodeTheme: {},
});
export type StyleRailPanelMessage = typeof StyleRailPanelMessage.Type;

/** The builder every view function of the rail takes. */
export type RailH = Html.H<StyleRailPanelMessage>;

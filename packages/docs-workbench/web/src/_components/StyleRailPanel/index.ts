import { Command, Component, UiSchema } from "@effect/ui";
import { Html, HtmlFiles } from "@effect/ui/html";
import { Effect, Schema } from "effect";
import { Fragment } from "../../../../../docs-viewer/src/effect-ui/view";
import { projectStorage } from "../../data/project-storage";
import { normalizeSettings } from "../../shared/style-rail-settings";
import { StyleRailNav } from "./_components/StyleRailNav";
import { StyleRailPane } from "./_components/StyleRailPane";
import { StyleRailFooter } from "./_components/StyleRailFooter";
import { StyleRailPanelMessage, StyleRailPaneIdData } from "./messages";
import { isStyleRailPaneId } from "./nav";
import { StyleRailPanelProps, StyleRailSettingsData } from "./types";

export { StyleRailPanelMessage } from "./messages";
export { StyleRailPanelProps } from "./types";

/**
 * Style rail — right-docked panel for live-tuning the docs theme, styled
 * with the docs' own semantic tokens so it follows light/dark. Every knob
 * resolves to CSS custom properties written onto <html>
 * (applyStyleRailVars), layered over theme/semantic.css; a knob at STOCK
 * REMOVES its override so the theme files stay authoritative.
 *
 * PERSISTENCE is two-layered (see the baseline block below
 * DEFAULT_STYLE_RAIL_SETTINGS): the durable, committable copy is the
 * `railDefaults` block of the repo's `themes/<id>/theme.json`, which every
 * consumer reads — a --theme-locked serve, a static export, a different
 * browser. A localStorage JSON blob sits ON TOP of it as this browser's
 * private override. Both are clamped on load.
 * Grain/softening effects ported from ccbcu client-dashboard's style rail.
 *
 * The rail holds only its pane selection. The settings, the dark flag and
 * the theme are the host's: every knob emits `RequestedSettings` with the
 * whole next settings object, and the host passes them back as props.
 */

const SELECTED_PANE_STORAGE_KEY = "docs-style-rail-selected";
const DEFAULT_PANE = "theme.presets";

/**
 * What the rail asks of its host. `RequestedSettings`: a knob, a pane reset,
 * Reset to defaults or an imported theme file. `RequestedDark`: the Dark mode
 * row or an imported theme file. `PickedTheme`: a theme button.
 * `RequestedSaveStyleToRepo`: the save button. `PickedCodeTheme` and
 * `RequestedCodeThemeImport`: the code theme picker and its import button.
 */
export const StyleRailPanelEvents = UiSchema.TaggedEnum({
  RequestedSettings: { settings: StyleRailSettingsData },
  RequestedDark: { dark: Schema.Boolean },
  PickedTheme: { id: Schema.String },
  RequestedSaveStyleToRepo: {},
  PickedCodeTheme: { id: Schema.String },
  RequestedCodeThemeImport: {},
});
export type StyleRailPanelEvents = typeof StyleRailPanelEvents.Type;

const StyleRailPanelModel = Schema.Struct({ selectedPaneId: StyleRailPaneIdData });
type StyleRailPanelModel = typeof StyleRailPanelModel.Type;

const Message = StyleRailPanelMessage;
const Events = StyleRailPanelEvents;

/** Reads the persisted pane selection; a retired or unknown id reads as none. */
export const ReadSelectedPane = Command.make("ReadSelectedPane", { args: {} }, () =>
  Effect.try(() => projectStorage.getItem(SELECTED_PANE_STORAGE_KEY)).pipe(
    Effect.orElseSucceed(() => null),
    Effect.map((stored) => Message.CompletedReadSelectedPane({ id: isStyleRailPaneId(stored) ? stored : null })),
  ));

/** Persists the pane selection. Without storage the selection lasts for the session. */
export const StoreSelectedPane = Command.make("StoreSelectedPane", { args: { id: Schema.String } }, ({ id }) =>
  Effect.try(() => projectStorage.setItem(SELECTED_PANE_STORAGE_KEY, id)).pipe(
    Effect.ignore,
    Effect.as(Component.noop),
  ));

/**
 * Downloads the theme file. The exported JSON is exactly the persisted
 * settings blob plus the dark flag; importing runs it through
 * normalizeSettings. See docs/20-implementation/40-theming.
 */
export const ExportTheme = Command.make(
  "ExportTheme",
  { args: { settings: StyleRailSettingsData, dark: Schema.Boolean } },
  ({ settings, dark }) =>
    Effect.sync(() => {
      const blob = new Blob([JSON.stringify({ version: 1, dark, settings }, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "docs-theme.json";
      anchor.click();
      URL.revokeObjectURL(url);
    }).pipe(Effect.as(Component.noop)),
);

/** A theme file's text as a theme: a hand-edited or stale-schema file degrades to clamped defaults. */
const parseThemeFile = (text: string) => {
  const parsed = JSON.parse(text) as { dark?: unknown; settings?: unknown };
  return {
    settings: normalizeSettings(parsed.settings ?? parsed),
    dark: typeof parsed.dark === "boolean" ? parsed.dark : null,
  };
};

/** Reads an imported theme file. A file that is not a theme file reads as none, and the theme stays. */
export const ReadThemeFile = Command.make("ReadThemeFile", { args: { file: Schema.instanceOf(File) } }, ({ file }) =>
  HtmlFiles.readAsText(file).pipe(
    Effect.flatMap((text) => Effect.try(() => parseThemeFile(text))),
    Effect.orElseSucceed(() => null),
    Effect.map((theme) => Message.CompletedReadThemeFile({ theme })),
  ));

/**
 * The rail's body (detail pane, section nav and the footer buttons) without
 * a frame or header: the app shell shows it in its inspector.
 */
export const StyleRailPanel = Html.component({
  name: "StyleRailPanel",
  props: StyleRailPanelProps,
  model: StyleRailPanelModel,
  message: StyleRailPanelMessage,
  events: StyleRailPanelEvents,
}).make({
  init: ($) => $.set({ selectedPaneId: DEFAULT_PANE }).run(ReadSelectedPane.make()),
  update: {
    CompletedReadSelectedPane: ($, { id }) => (id === null ? $.model : $.evolve({ selectedPaneId: id })),
    ClickedPane: ($, { id }) => $.evolve({ selectedPaneId: id }).run(StoreSelectedPane.make({ id })),
    EditedSettings: ($, { settings }) => $.emit(Events.RequestedSettings({ settings })),
    ToggledDarkMode: ($, { dark }) => $.emit(Events.RequestedDark({ dark })),
    ClickedThemePreset: ($, { id }) => $.emit(Events.PickedTheme({ id })),
    ClickedExportTheme: ($) => $.run(ExportTheme.make({ settings: $.props.settings, dark: $.props.dark })),
    ChoseThemeFile: ($, { file }) => $.run(ReadThemeFile.make({ file })),
    CompletedReadThemeFile: ($, { theme }) =>
      theme === null
        ? $.model
        : theme.dark === null
          ? $.emit(Events.RequestedSettings({ settings: theme.settings }))
          : $.emit(Events.RequestedSettings({ settings: theme.settings }), Events.RequestedDark({ dark: theme.dark })),
    ClickedSaveStyleToRepo: ($) => ($.props.canSaveStyleToRepo ? $.emit(Events.RequestedSaveStyleToRepo()) : $.model),
    PickedCodeTheme: ($, { id }) => $.emit(Events.PickedCodeTheme({ id })),
    ClickedImportCodeTheme: ($) => $.emit(Events.RequestedCodeThemeImport()),
  },
  view: (h, model) => {
    const { settings, dark, themes, activeThemeId, codeTheme } = h.props;
    const activeThemeName = themes.find((theme) => theme.id === activeThemeId)?.name ?? activeThemeId;
    const saveStyleLabel = h.props.canSaveStyleToRepo ? h.props.saveStyleLabel ?? "Save style to repo" : null;
    return Fragment(h, {
      slots: {
        children: [
          h.div.class("style-rail-two-pane").children(
            StyleRailPane(h, {
              selectedId: model.selectedPaneId,
              activeThemeName,
              activeThemeId,
              codeTheme,
              dark,
              settings,
              themes,
            }),
            StyleRailNav(h, { selectedId: model.selectedPaneId, settings }),
          ),
          StyleRailFooter(h, { saveStyleLabel }),
        ],
      },
    });
  },
});

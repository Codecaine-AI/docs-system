import { describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { DEFAULT_STYLE_RAIL_SETTINGS } from "../../shared/style-rail-settings";
import {
  ExportTheme,
  ReadSelectedPane,
  ReadThemeFile,
  StoreSelectedPane,
  StyleRailPanel,
  StyleRailPanelEvents as Events,
  StyleRailPanelMessage as Message,
  type StyleRailPanelProps,
} from "./index";

const run = <A,>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props: StyleRailPanelProps = {
  settings: DEFAULT_STYLE_RAIL_SETTINGS,
  dark: false,
  themes: [{ id: "default", name: "Default", source: "builtin" }],
  activeThemeId: "default",
  canSaveStyleToRepo: true,
  codeTheme: { themes: [], activeId: null, busy: false, status: null },
  baselineVersion: 0,
};

const custom = { ...DEFAULT_STYLE_RAIL_SETTINGS, accent: "green" as const };

/** A rail that read no stored selection. */
const started = (given: StyleRailPanelProps = props) =>
  Effect.gen(function* () {
    const s = yield* Story.make(StyleRailPanel, given);
    s.expectExact(ReadSelectedPane.make());
    s.resolve(ReadSelectedPane, Message.CompletedReadSelectedPane({ id: null }));
    return s;
  });

describe("StyleRailPanel story", () => {
  test("starts on Presets, takes the stored pane, and stores each pick", () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(StyleRailPanel, props);
      expect(s.model.selectedPaneId).toBe("theme.presets");
      s.resolve(ReadSelectedPane, Message.CompletedReadSelectedPane({ id: "layout.sidebar" }));
      expect(s.model.selectedPaneId).toBe("layout.sidebar");
      s.send(Message.ClickedPane({ id: "blocks.code" })).expectExact(StoreSelectedPane.make({ id: "blocks.code" }));
      expect(s.model.selectedPaneId).toBe("blocks.code");
      s.resolve(StoreSelectedPane, Component.noop);
    })));

  test("every edit, the dark row and the theme buttons are requests to the host", () =>
    run(Effect.gen(function* () {
      const s = yield* started();
      s.send(Message.EditedSettings({ settings: custom })).emitted(Events.RequestedSettings({ settings: custom }));
      s.send(Message.ToggledDarkMode({ dark: true })).emitted(Events.RequestedDark({ dark: true }));
      s.send(Message.ClickedThemePreset({ id: "default" })).emitted(Events.PickedTheme({ id: "default" }));
      s.send(Message.PickedCodeTheme({ id: "dark-plus" })).emitted(Events.PickedCodeTheme({ id: "dark-plus" }));
      s.send(Message.ClickedImportCodeTheme()).emitted(Events.RequestedCodeThemeImport());
      s.send(Message.ClickedSaveStyleToRepo()).emitted(Events.RequestedSaveStyleToRepo());
    })));

  test("a host that may not author the theme gets no save request", () =>
    run(Effect.gen(function* () {
      const s = yield* started({ ...props, canSaveStyleToRepo: false });
      // The story ends with no event left unacknowledged.
      s.send(Message.ClickedSaveStyleToRepo());
    })));

  test("export writes the current settings and dark flag; an import requests its settings, then its dark flag", () =>
    run(Effect.gen(function* () {
      const s = yield* started({ ...props, dark: true, settings: custom });
      s.send(Message.ClickedExportTheme()).expectExact(ExportTheme.make({ settings: custom, dark: true }));
      s.resolve(ExportTheme, Component.noop);

      const file = new File(["{}"], "theme.json", { type: "application/json" });
      s.send(Message.ChoseThemeFile({ file })).expectExact(ReadThemeFile.make({ file }));
      s.resolve(ReadThemeFile, Message.CompletedReadThemeFile({ theme: { settings: custom, dark: false } }));
      s.emitted(Events.RequestedSettings({ settings: custom }), Events.RequestedDark({ dark: false }));

      // A file with no dark flag leaves the mode alone.
      s.send(Message.ChoseThemeFile({ file })).expectExact(ReadThemeFile.make({ file }));
      s.resolve(ReadThemeFile, Message.CompletedReadThemeFile({ theme: { settings: custom, dark: null } }));
      s.emitted(Events.RequestedSettings({ settings: custom }));

      // Not a theme file: nothing changes.
      s.send(Message.ChoseThemeFile({ file })).expectExact(ReadThemeFile.make({ file }));
      s.resolve(ReadThemeFile, Message.CompletedReadThemeFile({ theme: null }));
    })));
});

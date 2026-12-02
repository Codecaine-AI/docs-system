import { describe, expect, test } from "bun:test";
import { Component } from "@effect/ui";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import { HtmlCommand } from "@effect/ui/html";
import {
  AppMessage,
  AppNoDeps,
  ApplyLook,
  BootTheme,
  ChooseCodeTheme,
  LoadTree,
  NavigateToDoc,
  NormalizeHash,
  ReadCodeThemes,
  StoreStyleOpen,
  WaitBeforeBootTimeout,
  WaitBeforeThemeSave,
  type AppProps,
} from "./App";
import { DEFAULT_STYLE_RAIL_SETTINGS } from "./shared/style-rail-settings";
import { themeWritePayload } from "./_lib/theme-boot";

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));

const props: AppProps = {
  isStatic: false,
  centralProject: false,
  initialPath: "guide",
  initialDark: false,
  initialStyleSettings: DEFAULT_STYLE_RAIL_SETTINGS,
  initialThemeId: "default",
  initialStyleOpen: true,
  initialSidebarCollapsed: false,
  sidebarShortcut: "Ctrl+\\",
};

const names = (s: { pending: ReadonlyArray<{ command: { name: string } }> }) => s.pending.map((p) => p.command.name).sort();
/** Answers every pending Command that reports nothing. */
const settle = (s: { pending: ReadonlyArray<{ command: { name: string } }>; resolve: (target: never, result: never) => unknown }) => {
  const silent = { ApplyLook, NormalizeHash, StoreStyleOpen, NavigateToDoc } as Record<string, unknown>;
  for (const pending of [...s.pending]) {
    const target = silent[pending.command.name];
    if (target) s.resolve(target as never, Component.noop as never);
  }
};

const persisted = JSON.stringify(themeWritePayload(DEFAULT_STYLE_RAIL_SETTINGS, false, "default", undefined));

/** A booted, unlocked serve whose theme folder holds the stock look. */
const booted = Effect.gen(function* () {
  const s = yield* Story.make(AppNoDeps, props);
  expect(names(s)).toEqual(["ApplyLook", "BootTheme", "LoadTree", "NormalizeHash", "ReadCodeThemes", "WaitBeforeBootTimeout"]);
  settle(s as never);
  s.keepPending(WaitBeforeBootTimeout);
  s.resolve(LoadTree, AppMessage.SucceededLoadTree({ tree: [] }));
  s.resolve(ReadCodeThemes, AppMessage.CompletedReadCodeThemes({ readVersion: 0, active: null, themes: null }));
  s.resolve(BootTheme, AppMessage.CompletedBootTheme({
    theme: null,
    themeId: "default",
    settings: DEFAULT_STYLE_RAIL_SETTINGS,
    dark: false,
    lastPersisted: persisted,
    locked: false,
    globalTheme: false,
    writable: true,
  }));
  settle(s as never);
  s.resolve(HtmlCommand.WaitForPaint, undefined as never);
  expect(s.model.booting).toBe(false);
  return s;
});

describe("App", () => {
  test("story: the theme boot applies the look and writes nothing back, then a knob change debounces one write", () =>
    run(Effect.gen(function* () {
      const s = yield* booted;
      expect(s.model.themeReady).toBe(true);
      // The look the folder holds is not written again.
      expect(names(s)).not.toContain("WaitBeforeThemeSave");
      const settings = { ...DEFAULT_STYLE_RAIL_SETTINGS, typography: { ...DEFAULT_STYLE_RAIL_SETTINGS.typography, fontSize: 21 } };
      s.send(AppMessage.RequestedStyleSettings({ settings }));
      settle(s as never);
      expect(names(s)).toContain("WaitBeforeThemeSave");
      // Back to the stored look: the pending write is dropped.
      s.send(AppMessage.RequestedStyleSettings({ settings: DEFAULT_STYLE_RAIL_SETTINGS }));
      settle(s as never);
      expect(names(s)).not.toContain("WaitBeforeThemeSave");
    })));

  test("story: the side peek closes an open Style inspector without storing it, and closing the peek reopens it", () =>
    run(Effect.gen(function* () {
      const s = yield* booted;
      s.send(AppMessage.OpenedPeek());
      expect([s.model.sidePeekOpen, s.model.styleOpen, s.model.peekClosedStyle]).toEqual([true, false, true]);
      expect(names(s)).not.toContain("StoreStyleOpen");
      s.send(AppMessage.ClosedPeek());
      expect([s.model.sidePeekOpen, s.model.styleOpen]).toEqual([false, true]);
      // An explicit close is stored and does not reopen after a peek.
      s.send(AppMessage.ClickedStyleButton());
      expect(s.model.styleOpen).toBe(false);
      expect(names(s)).toEqual(["HtmlCommand.focus", "StoreStyleOpen"]);
      s.resolve(StoreStyleOpen, Component.noop as never);
      s.resolve(HtmlCommand.Focus, { found: true } as never);
    })));

  test("story: a code theme read that started before a write keeps the written theme", () =>
    run(Effect.gen(function* () {
      const s = yield* booted;
      const written = { id: "b", codeTheme: { id: "b" } as never };
      s.send(AppMessage.PickedCodeTheme({ id: "b" }));
      s.resolve(ChooseCodeTheme, AppMessage.SucceededChooseCodeTheme({ active: written }));
      settle(s as never);
      s.send(AppMessage.CompletedReadCodeThemes({ readVersion: 0, active: { id: "a", codeTheme: { id: "a" } as never }, themes: null }));
      expect(s.model.codeThemeActiveId).toBe("b");
    })));

  test("story: a peek's Open in full navigates to a doc ref, and nowhere for a source ref", () =>
    run(Effect.gen(function* () {
      const s = yield* booted;
      s.send(AppMessage.RequestedNavigatePeek({ ref: { kind: "doc", path: "other" } as never }));
      expect(names(s)).toContain("NavigateToDoc");
      settle(s as never);
      s.send(AppMessage.RequestedNavigatePeek({ ref: { kind: "source", path: "src/x.ts" } as never }));
      expect(names(s)).not.toContain("NavigateToDoc");
    })));
});

import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { Component } from "@effect/ui";
import { HtmlCommand } from "@effect/ui/html";
import { Story } from "@effect/ui/testing";
import { Effect, type Scope } from "effect";
import {
  DARK_PLUS_CODE_THEME,
  LIGHT_PLUS_CODE_THEME,
  codeThemeListEntry,
  type CodeTheme,
} from "@codecaine-ai/docs-model/code-theme";

import {
  DEFAULT_STYLE_RAIL_SETTINGS,
  resetStyleRailBaseline,
  setStyleRailColorControls,
  type StyleRailSettings,
} from "../shared/style-rail-settings";
import {
  CODE_THEME_STYLE_ELEMENT_ID,
  applyCodeThemeStyle,
  codeThemeStyleCss,
} from "../_lib/code-theme-style";
import { codeThemeOptionLabel, importCodeTheme, readCodeThemes } from "../shared/useCodeTheme";
import { AppMessage, AppNoDeps, ApplyLook, BootTheme, ChooseCodeTheme, LoadTree, NormalizeHash, ReadCodeThemes, WaitBeforeBootTimeout, type AppProps } from "../App";

/**
 * The central code theme in the workbench: the scoped <style> that applies
 * the active theme to code panes, the picker labels, the fail-soft loader,
 * and App's handling of a read that races a write.
 */

const CURSOR_THEME: CodeTheme = {
  ...DARK_PLUS_CODE_THEME,
  id: "cursor-dark-plus",
  source: { editor: "cursor", label: "Dark+", settingsId: "Default Dark+" },
  roles: { ...DARK_PLUS_CODE_THEME.roles, keyword: "#111111" },
};

const withPanels = (codePanels: "dark" | "page", extra: Partial<StyleRailSettings> = {}): StyleRailSettings => ({
  ...DEFAULT_STYLE_RAIL_SETTINGS,
  ...extra,
  typography: { ...DEFAULT_STYLE_RAIL_SETTINGS.typography, codePanels },
});

beforeEach(() => resetStyleRailBaseline());
afterEach(() => {
  document.getElementById(CODE_THEME_STYLE_ELEMENT_ID)?.remove();
});

describe("code theme style", () => {
  it.each([
    ["dark panels: every code pane, outranking the (0,3,0) rail mirror", () => {
      const css = codeThemeStyleCss(CURSOR_THEME, withPanels("dark"));
      expect(css.startsWith(':root[data-code-panels="dark"] [data-code-surface][data-code-surface] {')).toBe(true);
      expect(css).toContain("--syntax-keyword: #111111;");
      expect(css).toContain("--docs-code-block-bg: #1E1E1E;");
      expect(css).toContain("--docs-code-fg: #D4D4D4;");
      expect(css).toContain("--docs-code-selection: #264F78;");
    }],
    ["page panels: only on a page of the theme's own type", () => {
      expect(codeThemeStyleCss(DARK_PLUS_CODE_THEME, withPanels("page"))).toContain(
        ':root[data-code-panels="page"][data-theme="dark"] [data-code-surface][data-code-surface] {',
      );
      expect(codeThemeStyleCss(LIGHT_PLUS_CODE_THEME, withPanels("page"))).toContain(
        ':root[data-code-panels="page"]:not([data-theme="dark"]) [data-code-surface][data-code-surface] {',
      );
    }],
  ])("%s", (_title: string, run: () => void | Promise<void>) => run());

  it("dark panels on a dark page: the surface drops to the inset color, syntax stays the theme's", () => {
    const css = codeThemeStyleCss(CURSOR_THEME, withPanels("dark"));
    const darkPage = css.split(':root[data-code-panels="dark"]:is(.dark, [data-theme="dark"]) [data-code-surface][data-code-surface] {')[1] ?? "";
    expect(darkPage).toContain("--docs-code-block-bg: var(--palette-inset);");
    expect(darkPage).toContain("--docs-code-block-border: var(--palette-rule);");
    expect(darkPage).not.toContain("--syntax-");
    // An explicit rail code background still wins on the dark page while the
    // rail's color controls are on; hidden (the shipped state), the pick does
    // not paint, so the dark-page surface stays.
    const withRailBg = withPanels("dark", { components: { code: { bg: "#123456" } } });
    setStyleRailColorControls(true);
    try {
      expect(codeThemeStyleCss(CURSOR_THEME, withRailBg)).not.toContain("--docs-code-block-bg:");
    } finally {
      setStyleRailColorControls(false);
    }
    expect(codeThemeStyleCss(CURSOR_THEME, withRailBg)).toContain("--docs-code-block-bg: var(--palette-inset);");
    // Panels that follow the page keep the theme's own surface.
    expect(codeThemeStyleCss(DARK_PLUS_CODE_THEME, withPanels("page"))).not.toContain("--palette-inset");
  });

  it("leaves out every var an explicit rail override sets, so the rail keeps winning", () => {
    const settings = withPanels("dark", { components: { code: { keyword: "#ABCDEF" } } });
    setStyleRailColorControls(true);
    try {
      const css = codeThemeStyleCss(CURSOR_THEME, settings);
      expect(css).not.toContain("--syntax-keyword:");
      expect(css).toContain("--syntax-string: #CE9178;");
    } finally {
      setStyleRailColorControls(false);
    }
    // Hidden color controls (the shipped state): a stored color pick does not
    // paint, so the code theme keeps its own keyword color.
    expect(codeThemeStyleCss(CURSOR_THEME, settings)).toContain("--syntax-keyword: #111111;");
  });

  it("emits font-style vars only for styled roles", () => {
    const css = codeThemeStyleCss({ ...CURSOR_THEME, fontStyle: { comment: "italic" } }, withPanels("dark"));
    expect(css).toContain("--syntax-comment-font-style: italic;");
    expect(css).toContain("--syntax-comment-font-weight: normal;");
    expect(css).not.toContain("--syntax-keyword-font-style");
  });

  it("writes one managed <style>, emptied when there is no theme", () => {
    applyCodeThemeStyle(CURSOR_THEME, withPanels("dark"));
    applyCodeThemeStyle(CURSOR_THEME, withPanels("dark"));
    expect(document.querySelectorAll(`#${CODE_THEME_STYLE_ELEMENT_ID}`)).toHaveLength(1);
    expect(document.getElementById(CODE_THEME_STYLE_ELEMENT_ID)?.textContent).toContain("--syntax-keyword");
    applyCodeThemeStyle(null, withPanels("dark"));
    expect(document.getElementById(CODE_THEME_STYLE_ELEMENT_ID)?.textContent).toBe("");
  });
});

describe("code theme picker", () => {
  it("labels themes with their editor name and source", () => {
    expect(codeThemeOptionLabel(codeThemeListEntry(CURSOR_THEME))).toBe("Default Dark+ (Cursor)");
    expect(codeThemeOptionLabel(codeThemeListEntry(DARK_PLUS_CODE_THEME))).toBe("Dark+ (built-in)");
    expect(codeThemeOptionLabel({ ...codeThemeListEntry(CURSOR_THEME), name: "My Dark" })).toBe("My Dark (Cursor)");
  });
});

describe("code theme loader", () => {
  const originalFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("fails soft when the API is unavailable", async () => {
    globalThis.fetch = mock(async () => new Response("nope", { status: 404 })) as unknown as typeof fetch;
    const result = await readCodeThemes();
    expect(globalThis.fetch).toHaveBeenCalled();
    expect(result).toEqual({ active: null, themes: null });
  });

  it("loads the active theme, then imports from the editor and activates the result", async () => {
    let active = DARK_PLUS_CODE_THEME;
    const calls: string[] = [];
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      if (url === "api/code-themes/active" && method === "GET") return Response.json({ id: active.id, codeTheme: active });
      if (url === "api/code-themes/active" && method === "PUT") {
        active = CURSOR_THEME;
        return Response.json({ id: active.id, codeTheme: active });
      }
      if (url === "api/code-themes/import") return Response.json({ codeTheme: CURSOR_THEME, warnings: [] }, { status: 201 });
      if (url === "api/code-themes") {
        const list = [DARK_PLUS_CODE_THEME, LIGHT_PLUS_CODE_THEME, ...(active === CURSOR_THEME ? [CURSOR_THEME] : [])];
        return Response.json({ codeThemes: list.map(codeThemeListEntry) });
      }
      return new Response("unexpected", { status: 500 });
    }) as unknown as typeof fetch;

    const loaded = await readCodeThemes();
    expect(loaded.active?.codeTheme.id).toBe("dark-plus");
    expect(loaded.themes).toHaveLength(2);

    const imported = await importCodeTheme();
    expect(imported.text).toBe("Imported Default Dark+ (Cursor)");
    expect(imported.active.codeTheme.id).toBe("cursor-dark-plus");
    expect(imported.active.id).toBe("cursor-dark-plus");
    expect(imported.themes?.map((entry) => entry.id)).toContain("cursor-dark-plus");
    expect(calls).toContain("POST api/code-themes/import");
    expect(calls).toContain("PUT api/code-themes/active");
  });
});

describe("App's code theme", () => {
  const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));
  const props: AppProps = {
    isStatic: false,
    centralProject: false,
    initialPath: null,
    initialDark: false,
    initialStyleSettings: DEFAULT_STYLE_RAIL_SETTINGS,
    initialThemeId: "default",
    initialStyleOpen: false,
    initialSidebarCollapsed: false,
    sidebarShortcut: "Ctrl+\\",
  };
  const active = (theme: CodeTheme) => ({ id: theme.id, codeTheme: theme });
  const list = [DARK_PLUS_CODE_THEME, LIGHT_PLUS_CODE_THEME, CURSOR_THEME].map(codeThemeListEntry);

  it.each([
    { readStarts: "before selection", readArrives: "before success" },
    { readStarts: "before selection", readArrives: "after success" },
    { readStarts: "during selection", readArrives: "before success" },
    { readStarts: "during selection", readArrives: "after success" },
  ])("keeps a saved selection when a focus read starts $readStarts and arrives $readArrives", ({ readStarts, readArrives }) =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(AppNoDeps, props);
      // The shell's other boot work stays out of this test.
      s.keepPending(LoadTree).keepPending(BootTheme).keepPending(WaitBeforeBootTimeout);
      s.resolve(NormalizeHash, Component.noop as never).resolve(ApplyLook, Component.noop as never);
      s.resolve(ReadCodeThemes, AppMessage.CompletedReadCodeThemes({ readVersion: 0, active: active(DARK_PLUS_CODE_THEME), themes: list }));
      s.resolve(ApplyLook, Component.noop as never);
      expect(s.model.codeThemeActiveId).toBe("dark-plus");

      const focus = () => s.send(AppMessage.FocusedWindow());
      const select = () => s.send(AppMessage.PickedCodeTheme({ id: "light-plus" }));
      // The first of the two stays in flight while the second starts.
      if (readStarts === "before selection") {
        focus();
        s.keepPending(ReadCodeThemes);
        select();
      } else {
        select();
        s.keepPending(ChooseCodeTheme);
        focus();
      }
      expect(s.model.codeThemeBusy).toBe(true);
      // The read started before the write landed, so it carries the old theme.
      const staleRead = AppMessage.CompletedReadCodeThemes({ readVersion: 0, active: active(DARK_PLUS_CODE_THEME), themes: list });
      if (readArrives === "before success") {
        s.resolve(ReadCodeThemes, staleRead).resolve(ApplyLook, Component.noop as never);
        expect(s.model.codeThemeActiveId).toBe("dark-plus");
      } else {
        s.keepPending(ReadCodeThemes);
      }
      s.resolve(ChooseCodeTheme, AppMessage.SucceededChooseCodeTheme({ active: active(LIGHT_PLUS_CODE_THEME) }));
      s.resolve(ApplyLook, Component.noop as never);
      expect(s.model.codeThemeBusy).toBe(false);
      expect(s.model.codeThemeActiveId).toBe("light-plus");
      if (readArrives === "after success") s.resolve(ReadCodeThemes, staleRead);
      expect(s.model.codeThemeActiveId).toBe("light-plus");
      expect(s.model.codeTheme?.roles.keyword).toBe("#0000FF");

      // A read that starts after the write is fresh again.
      focus();
      s.resolve(ReadCodeThemes, AppMessage.CompletedReadCodeThemes({ readVersion: 1, active: active(CURSOR_THEME), themes: list }));
      s.resolve(ApplyLook, Component.noop as never);
      expect(s.model.codeThemeActiveId).toBe("cursor-dark-plus");
      expect(s.model.codeTheme?.roles.keyword).toBe("#111111");

      // Settle the boot work the test kept aside.
      s.resolve(LoadTree, AppMessage.SucceededLoadTree({ tree: [] }));
      s.resolve(WaitBeforeBootTimeout, AppMessage.CompletedWaitBeforeBootTimeout());
      s.resolve(HtmlCommand.WaitForPaint, undefined as never);
      s.resolve(BootTheme, AppMessage.CompletedBootTheme({
        theme: null,
        themeId: "default",
        settings: DEFAULT_STYLE_RAIL_SETTINGS,
        dark: false,
        lastPersisted: "",
        locked: true,
        globalTheme: false,
        writable: false,
      }));
      s.resolve(ApplyLook, Component.noop as never);
      s.resolve(HtmlCommand.WaitForPaint, undefined as never);
    })),
  );
});

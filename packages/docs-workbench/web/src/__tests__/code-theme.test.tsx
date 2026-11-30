import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";
import { act, cleanup, fireEvent, renderHook, screen, within } from "@testing-library/react";
import { useState } from "react";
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
  StyleRailPanel,
} from "../_components/StyleRailPanel";
import {
  CODE_THEME_STYLE_ELEMENT_ID,
  applyCodeThemeStyle,
  codeThemeStyleCss,
} from "../_lib/code-theme-style";
import { codeThemeOptionLabel, useCodeTheme, type CodeThemeControls } from "../shared/useCodeTheme";

/**
 * The central code theme in the workbench: the scoped <style> that applies
 * the active theme to code panes, the Typography pane picker, and the
 * fail-soft loader.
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
  cleanup();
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

  function Harness({ controls }: { controls: CodeThemeControls }) {
    const [settings, setSettings] = useState(DEFAULT_STYLE_RAIL_SETTINGS);
    return (
      <aside>
        <StyleRailPanel
          activeThemeId="default"
          codeTheme={controls}
          dark={false}
          onDarkChange={() => {}}
          onSelectTheme={() => {}}
          onSettingsChange={setSettings}
          settings={settings}
          themes={[{ id: "default", name: "Default", source: "builtin" }]}
        />
      </aside>
    );
  }

  const openTypography = () => {
    const navigation = screen.getByRole("navigation", { name: "Style sections" });
    fireEvent.click(within(navigation).getByRole("button", { name: /^Typography/ }));
  };
});

describe("useCodeTheme", () => {
  const originalFetch = globalThis.fetch;
  // Settles the hook's fetch chains with microtasks only — no timers, so the
  // test does not depend on timer state other suites may leave behind.
  const settle = () =>
    act(async () => {
      for (let i = 0; i < 50; i += 1) await Promise.resolve();
    });
  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("fails soft when the API is unavailable", async () => {
    globalThis.fetch = mock(async () => new Response("nope", { status: 404 })) as unknown as typeof fetch;
    const { result } = renderHook(() => useCodeTheme());
    await settle();
    expect(globalThis.fetch).toHaveBeenCalled();
    expect(result.current.theme).toBeNull();
    expect(result.current.controls.themes).toEqual([]);
  });

  it.each([
    { readStarts: "before selection", readArrives: "before success" },
    { readStarts: "before selection", readArrives: "after success" },
    { readStarts: "during selection", readArrives: "before success" },
    { readStarts: "during selection", readArrives: "after success" },
  ])("keeps a saved selection when a focus read starts $readStarts and arrives $readArrives", async ({
    readStarts,
    readArrives,
  }) => {
    let saved = DARK_PLUS_CODE_THEME;
    let holdRead = false;
    const releaseRead = Promise.withResolvers<void>();
    const releaseWrite = Promise.withResolvers<void>();
    globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "api/code-themes") {
        return Response.json({
          codeThemes: [DARK_PLUS_CODE_THEME, LIGHT_PLUS_CODE_THEME, CURSOR_THEME].map(codeThemeListEntry),
        });
      }
      if (url === "api/code-themes/active") {
        if (init?.method === "PUT") {
          const { id } = JSON.parse(String(init.body));
          if (id !== "light-plus") return new Response("unknown theme", { status: 400 });
          await releaseWrite.promise;
          saved = LIGHT_PLUS_CODE_THEME;
        }
        const response = Response.json({ id: saved.id, codeTheme: saved });
        if (init?.method !== "PUT" && holdRead) await releaseRead.promise;
        return response;
      }
      return new Response("unexpected", { status: 500 });
    }) as unknown as typeof fetch;

    const { result } = renderHook(() => useCodeTheme());
    await settle();
    expect(result.current.controls.activeId).toBe("dark-plus");

    const focus = () => act(() => window.dispatchEvent(new Event("focus")));
    const select = () => act(() => result.current.controls.onSelect("light-plus"));
    holdRead = true;
    if (readStarts === "before selection") {
      focus();
      select();
    } else {
      select();
      focus();
    }

    if (readArrives === "before success") {
      releaseRead.resolve();
      await settle();
      expect(result.current.controls.activeId).toBe("dark-plus");
    }
    releaseWrite.resolve();
    await settle();
    expect(result.current.controls.busy).toBe(false);
    expect(result.current.controls.activeId).toBe("light-plus");

    releaseRead.resolve();
    await settle();
    expect(result.current.controls.activeId).toBe("light-plus");
    expect(result.current.theme?.roles.keyword).toBe("#0000FF");

    saved = CURSOR_THEME;
    holdRead = false;
    focus();
    await settle();
    expect(result.current.controls.activeId).toBe("cursor-dark-plus");
    expect(result.current.theme?.roles.keyword).toBe("#111111");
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

    const { result } = renderHook(() => useCodeTheme());
    await settle();
    expect(result.current.theme?.id).toBe("dark-plus");
    expect(result.current.controls.themes).toHaveLength(2);

    act(() => result.current.controls.onImport());
    await settle();
    expect(result.current.controls.status?.text).toBe("Imported Default Dark+ (Cursor)");
    expect(result.current.theme?.id).toBe("cursor-dark-plus");
    expect(result.current.controls.activeId).toBe("cursor-dark-plus");
    expect(result.current.controls.themes.map((entry) => entry.id)).toContain("cursor-dark-plus");
    expect(calls).toContain("POST api/code-themes/import");
    expect(calls).toContain("PUT api/code-themes/active");
  });
});

import type { CodeTheme } from "@codecaine-ai/docs-model/code-theme";
import { themeStorage } from "../data/project-storage";
import type { StyleRailSettings } from "../shared/style-rail-settings";
import { applyCodeThemeStyle } from "./code-theme-style";
import { THEME_STORAGE_KEY } from "./constants";
import { saveStyleRailSettings } from "./style-rail-storage";
import { applyBlockLayoutOverrideCss, applyStyleRailVars } from "./style-rail-apply";
import { applyTheme } from "./theme-boot";

/**
 * Puts the shell's look on the document: light/dark, the rail's custom
 * properties and the per-block-type lane overrides (they cannot BE custom
 * properties — each one targets a different `[data-doc-lane][data-doc-block-type]`
 * pair — so they go out as real rules in a managed <style>; applied together
 * so the two halves of the rail's output can never drift a frame apart), and
 * the active code theme, scoped to code panes (it reads the rail's vars so an
 * explicit rail override of a code token keeps winning).
 *
 * `persist` writes the instant cache. It is false on a locked (or
 * not-yet-resolved) serve: the settings in play are the repo theme's, and
 * echoing them into this origin's localStorage would seed drift for any
 * future unlocked run.
 */
export function applyLook(dark: boolean, settings: StyleRailSettings, codeTheme: CodeTheme | null, persist: boolean): void {
  applyTheme(dark);
  applyStyleRailVars(settings);
  applyBlockLayoutOverrideCss(settings);
  applyCodeThemeStyle(codeTheme, settings);
  if (!persist) return;
  themeStorage.setItem(THEME_STORAGE_KEY, dark ? "dark" : "light");
  saveStyleRailSettings(settings);
}

import type { CodeTheme, CodeThemeListEntry } from "@codecaine-ai/docs-model/code-theme";
import { Schema } from "effect";

import {
  IS_STATIC,
  getActiveCodeTheme,
  getCodeThemes,
  importCodeThemeFromEditor,
  setActiveCodeTheme,
} from "../data/api";

/**
 * The machine's ACTIVE code theme plus the rail's picker state.
 *
 * App reads the active theme on mount and whenever the window regains focus
 * (a `docs code-theme use|import --use` from a terminal shows up on return).
 * Every failure is soft: the theme stays null and code panes keep the
 * stylesheets' built-in tokens — a static export never even asks.
 *
 * (The module keeps its old path, which the Style rail imports; it holds no
 * React hook any more. App owns the state and runs the reads and writes as
 * Commands over the functions below.)
 */

export const CodeThemeStatus = Schema.Struct({
  kind: Schema.Literals(["ok", "error"]),
  text: Schema.String,
});
export type CodeThemeStatus = typeof CodeThemeStatus.Type;

/** A code theme list entry: JSON from the server, crossing as it is. */
export const CodeThemeListData = Schema.declare(
  (value: unknown): value is ReadonlyArray<CodeThemeListEntry> => Array.isArray(value),
);

/** An active code theme: JSON from the server, crossing as it is. */
export const CodeThemeData = Schema.declare(
  (value: unknown): value is CodeTheme => typeof value === "object" && value !== null,
);

/**
 * What the code theme picker shows. A pick is the picker's
 * `PickedCodeTheme({ id })` event and the import button its
 * `RequestedCodeThemeImport()` event (they were the `onSelect` and `onImport`
 * callbacks).
 */
export const CodeThemeControls = Schema.Struct({
  themes: CodeThemeListData,
  activeId: Schema.NullOr(Schema.String),
  busy: Schema.Boolean,
  status: Schema.NullOr(CodeThemeStatus),
});
export type CodeThemeControls = typeof CodeThemeControls.Type;

const EDITOR_NAMES: Record<string, string> = { cursor: "Cursor", vscode: "VS Code", file: "file" };

/** Picker label: the editor's own theme name plus where it came from ("Default Dark+ (Cursor)"). */
export function codeThemeOptionLabel(entry: Pick<CodeThemeListEntry, "name" | "source">): string {
  const { source } = entry;
  if (source.editor === "builtin") return `${entry.name} (built-in)`;
  // A custom --name wins over the editor's settings label.
  const custom = source.label !== undefined && entry.name !== source.label;
  const label = custom ? entry.name : (source.settingsId ?? entry.name);
  return `${label} (${EDITOR_NAMES[source.editor] ?? source.editor})`;
}

export function codeThemeErrorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export type ActiveCodeTheme = { id: string; codeTheme: CodeTheme };

/** The active theme and the catalogue, each null when its read failed. A static export reads nothing. */
export async function readCodeThemes(): Promise<{
  active: ActiveCodeTheme | null;
  themes: ReadonlyArray<CodeThemeListEntry> | null;
}> {
  if (IS_STATIC) return { active: null, themes: null };
  const [active, list] = await Promise.allSettled([getActiveCodeTheme(), getCodeThemes()]);
  return {
    active: active.status === "fulfilled" ? active.value : null,
    themes: list.status === "fulfilled" ? list.value.codeThemes : null,
  };
}

export const chooseCodeTheme = (id: string): Promise<ActiveCodeTheme> => setActiveCodeTheme(id);

/**
 * Imports the editor's theme and makes it active. Resolves with the active
 * theme, the status text and the refreshed catalogue (null when that read failed).
 */
export async function importCodeTheme(): Promise<{
  active: ActiveCodeTheme;
  text: string;
  themes: ReadonlyArray<CodeThemeListEntry> | null;
}> {
  const { codeTheme, warnings } = await importCodeThemeFromEditor("auto");
  const active = await setActiveCodeTheme(codeTheme.id);
  const text = [`Imported ${codeThemeOptionLabel(codeTheme)}`, ...warnings].join(" — ");
  const list = await getCodeThemes().catch(() => null);
  return { active, text, themes: list ? list.codeThemes : null };
}

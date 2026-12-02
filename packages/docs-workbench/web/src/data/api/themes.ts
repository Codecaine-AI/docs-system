import type { CodeTheme, CodeThemeListEntry } from "@codecaine-ai/docs-model/code-theme";
import { ApiError, IS_STATIC, fetchJson, postJson, assertWritable } from "./http";
import { Schema } from "effect"

// ---------------------------------------------------------------------------
// Theme folders (docs/20-implementation/40-theming)
// ---------------------------------------------------------------------------

/** The reserved id of the shared theme every project renders when the host supports it. */
export const GLOBAL_THEME_ID = "global";

export const ThemeListEntry = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  name: Schema.mutableKey(Schema.String),
  global: Schema.mutableKey(Schema.optionalKey(Schema.Boolean))
})
export type ThemeListEntry = typeof ThemeListEntry.Type

export const ThemeWirePayload = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  manifest: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown))),
  components: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown)))))
})
export type ThemeWirePayload = typeof ThemeWirePayload.Type

// TODO(port:A-FN): getThemes: it returns `fetchJson(`api/themes`)`, which may be a Promise
/** Repo themes/ catalogue; a static export has one snapshot but no selectable catalogue. */
export async function getThemes(): Promise<{ themes: ThemeListEntry[] }> {
  if (IS_STATIC) return { themes: [] };
  return fetchJson(`api/themes`);
}

// TODO(port:A-FN): getTheme: it returns `fetchJson(`data/theme.json`)`, which may be a Promise
/**
 * The repo theme behind the style rail's baseline. A static export has no
 * server, so `docs-cli export` pregenerates this exact response shape into
 * `data/theme.json` (see docs-workbench/src/export.ts) — without it an
 * exported site would boot at STOCK defaults and silently drop every tuned
 * `--style-*` value. Only the exported theme exists there, so the id is not
 * part of the static path.
 */
export async function getTheme(id: string): Promise<{ theme: ThemeWirePayload }> {
  if (IS_STATIC) return fetchJson(`data/theme.json`);
  return fetchJson(`api/themes/${encodeURIComponent(id)}`);
}

// ---------------------------------------------------------------------------
// Code themes — the central code style (docs-server code-themes.ts)
// ---------------------------------------------------------------------------

// TODO(port:A-FN): getCodeThemes: it returns `fetchJson(`api/code-themes`)`, which may be a Promise
/** Built-in + imported code themes. A static export has no catalogue. */
export async function getCodeThemes(): Promise<{ codeThemes: CodeThemeListEntry[] }> {
  if (IS_STATIC) return { codeThemes: [] };
  return fetchJson(`api/code-themes`);
}

// TODO(port:A-FN): getActiveCodeTheme: it returns `fetchJson(`api/code-themes/active`)`, which may be a Promise
/**
 * The machine's active code theme. Throws in a static export (and on a host
 * without the route) — callers fail soft and keep the stylesheet's built-in
 * code tokens.
 */
export async function getActiveCodeTheme(): Promise<{ id: string; codeTheme: CodeTheme }> {
  if (IS_STATIC) throw new ApiError("No code themes in a static docs export.", 404);
  return fetchJson(`api/code-themes/active`);
}

// TODO(port:A-FN): setActiveCodeTheme: it returns `fetchJson(`api/code-themes/active`, { method:...`, which may be a Promise
export async function setActiveCodeTheme(id: string): Promise<{ id: string; codeTheme: CodeTheme }> {
  assertWritable("Choosing a code theme");
  return fetchJson(`api/code-themes/active`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
}

// TODO(port:A-FN): importCodeThemeFromEditor: it returns `postJson(`api/code-themes/import`, { from })`, which may be a Promise
/** Imports the active VS Code / Cursor theme (`auto` prefers Cursor) into the central store. */
export async function importCodeThemeFromEditor(
  from: "auto" | "cursor" | "vscode" = "auto",
): Promise<{ codeTheme: CodeTheme; warnings: string[] }> {
  assertWritable("Importing a code theme");
  return postJson(`api/code-themes/import`, { from });
}

// TODO(port:A-FN): saveTheme: it returns `postJson(`api/themes`, payload)`, which may be a Promise
export async function saveTheme(
  payload: ThemeWirePayload,
): Promise<{ theme: ThemeWirePayload }> {
  assertWritable("Saving a theme");
  return postJson(`api/themes`, payload);
}

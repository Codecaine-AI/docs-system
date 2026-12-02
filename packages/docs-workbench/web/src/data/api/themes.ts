import type { CodeTheme, CodeThemeListEntry } from "@codecaine-ai/docs-model/code-theme";
import { ApiError, IS_STATIC, fetchJson, fetchJsonEffect, postJson, assertWritable } from "./http";
import { Effect, Schema } from "effect"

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

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
/** Repo themes/ catalogue; a static export has one snapshot but no selectable catalogue. */
export async function getThemes(): Promise<{ themes: ThemeListEntry[] }> {
  if (IS_STATIC) return { themes: [] };
  return fetchJson(`api/themes`);
}

/**
 * The repo theme behind the style rail's baseline. A static export has no
 * server, so `docs-cli export` pregenerates this exact response shape into
 * `data/theme.json` (see docs-workbench/src/export.ts) — without it an
 * exported site would boot at STOCK defaults and silently drop every tuned
 * `--style-*` value. Only the exported theme exists there, so the id is not
 * part of the static path.
 */
export const getThemeEffect = (id: string) =>
  fetchJsonEffect<{ theme: ThemeWirePayload }>(IS_STATIC ? `data/theme.json` : `api/themes/${encodeURIComponent(id)}`);

/** Promise facade of getThemeEffect; rejects with ApiError. */
export function getTheme(id: string): Promise<{ theme: ThemeWirePayload }> {
  return Effect.runPromise(getThemeEffect(id));
}

// ---------------------------------------------------------------------------
// Code themes — the central code style (docs-server code-themes.ts)
// ---------------------------------------------------------------------------

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
/** Built-in + imported code themes. A static export has no catalogue. */
export async function getCodeThemes(): Promise<{ codeThemes: CodeThemeListEntry[] }> {
  if (IS_STATIC) return { codeThemes: [] };
  return fetchJson(`api/code-themes`);
}

/**
 * The machine's active code theme. Throws in a static export (and on a host
 * without the route) — callers fail soft and keep the stylesheet's built-in
 * code tokens.
 */
export function getActiveCodeTheme(): Promise<{ id: string; codeTheme: CodeTheme }> {
  return Effect.runPromise(
    IS_STATIC
      ? Effect.fail(new ApiError("No code themes in a static docs export.", 404))
      : fetchJsonEffect<{ id: string; codeTheme: CodeTheme }>(`api/code-themes/active`),
  );
}

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
export async function setActiveCodeTheme(id: string): Promise<{ id: string; codeTheme: CodeTheme }> {
  assertWritable("Choosing a code theme");
  return fetchJson(`api/code-themes/active`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id }),
  });
}

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
/** Imports the active VS Code / Cursor theme (`auto` prefers Cursor) into the central store. */
export async function importCodeThemeFromEditor(
  from: "auto" | "cursor" | "vscode" = "auto",
): Promise<{ codeTheme: CodeTheme; warnings: string[] }> {
  assertWritable("Importing a code theme");
  return postJson(`api/code-themes/import`, { from });
}

// Stays async: a thin Promise wrapper; fetchJson and postJson own the Effect port and the ApiError.
export async function saveTheme(
  payload: ThemeWirePayload,
): Promise<{ theme: ThemeWirePayload }> {
  assertWritable("Saving a theme");
  return postJson(`api/themes`, payload);
}

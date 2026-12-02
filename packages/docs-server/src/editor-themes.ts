import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { copyFile, mkdtemp, readFile, rm } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

import type { TextMateRule, VscodeThemeData } from "@codecaine-ai/docs-model/code-theme";
import { Data, Effect, Schema } from "effect"

import { type FsError, runFsPromise, tryFs, trySyncFs } from "./fs-effect";
import { invariant } from "./lib/invariant";

/**
 * Editor theme discovery for code-theme imports (code-themes.ts).
 *
 * VS Code and Cursor persist the ACTIVE color theme fully resolved (include
 * chains merged, extension theme loaded) in their global state DB:
 * `<userDir>/globalStorage/state.vscdb`, table ItemTable, key
 * `colorThemeData`. Reading that row is the only source that exactly
 * matches what the editor paints. `<userDir>/settings.json`
 * `workbench.colorTheme` names the theme the user picked — reported as a
 * cross-check (they disagree while the editor auto-switches light/dark).
 *
 * The fallback source is a theme JSON FILE (VS Code theme format: JSONC,
 * `include` chains, `tokenColors` inline or as a path to another JSON file).
 */

export const EditorId = Schema.Literals(["cursor", "vscode"])
export type EditorId = typeof EditorId.Type

export const EDITOR_LABELS: Record<EditorId, string> = { cursor: "Cursor", vscode: "VS Code" };

const EDITOR_APP_DIRS: Record<EditorId, string> = { cursor: "Cursor", vscode: "Code" };

// Port note (S-STRUCT): EditorEnvironment stays a TypeScript type: it uses the type NodeJS.Platform, which has no Schema here.
export type EditorEnvironment = {
  platform?: NodeJS.Platform;
  home?: string;
  env?: Record<string, string | undefined>;
};

/** The editor's `User` directory for this platform. */
export function editorUserDir(editor: EditorId, environment: EditorEnvironment = {}): string {
  const platform = environment.platform ?? process.platform;
  const env = environment.env ?? process.env;
  const home = environment.home ?? env.HOME ?? homedir();
  const app = EDITOR_APP_DIRS[editor];
  if (platform === "darwin") return join(home, "Library", "Application Support", app, "User");
  if (platform === "win32") {
    return join(env.APPDATA ?? join(home, "AppData", "Roaming"), app, "User");
  }
  return join(env.XDG_CONFIG_HOME ?? join(home, ".config"), app, "User");
}

export function editorStateDbPath(editor: EditorId, environment?: EditorEnvironment): string {
  return join(editorUserDir(editor, environment), "globalStorage", "state.vscdb");
}

export function editorSettingsPath(editor: EditorId, environment?: EditorEnvironment): string {
  return join(editorUserDir(editor, environment), "settings.json");
}

/** Editors with a state DB on this machine, Cursor first. */
export function installedEditors(environment?: EditorEnvironment): EditorId[] {
  return (["cursor", "vscode"] as const).filter((editor) => existsSync(editorStateDbPath(editor, environment)));
}

/**
 * Parses JSONC (VS Code settings / theme files): `//` and block comments
 * and trailing commas are allowed; string contents are left untouched.
 */
export function parseJsonc(text: string): unknown {
  let out = "";
  let index = 0;
  const length = text.length;
  while (index < length) {
    const ch = text[index];
    if (ch === '"') {
      let end = index + 1;
      while (end < length && text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      out += text.slice(index, end + 1);
      index = end + 1;
    } else if (ch === "/" && text[index + 1] === "/") {
      while (index < length && text[index] !== "\n") index += 1;
    } else if (ch === "/" && text[index + 1] === "*") {
      const end = text.indexOf("*/", index + 2);
      index = end === -1 ? length : end + 2;
    } else {
      out += ch;
      index += 1;
    }
  }
  // Trailing commas: a comma followed only by whitespace before } or ].
  // Strings were copied verbatim above, so rescan skipping them.
  let result = "";
  index = 0;
  while (index < out.length) {
    const ch = out[index];
    if (ch === '"') {
      let end = index + 1;
      while (end < out.length && out[end] !== '"') end += out[end] === "\\" ? 2 : 1;
      result += out.slice(index, end + 1);
      index = end + 1;
      continue;
    }
    if (ch === ",") {
      let next = index + 1;
      while (next < out.length && /\s/.test(out.charAt(next))) next += 1;
      if (out[next] === "}" || out[next] === "]") {
        index += 1;
        continue;
      }
    }
    result += ch;
    index += 1;
  }
  return JSON.parse(result);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// Stays async: it never fails; an absent or unreadable setting is undefined.
/** Reads `workbench.colorTheme` from the editor's settings.json (undefined when absent/unreadable). */
export async function readEditorColorThemeSetting(
  editor: EditorId,
  environment?: EditorEnvironment,
): Promise<string | undefined> {
  try {
    const settings = parseJsonc(await readFile(editorSettingsPath(editor, environment), "utf8"));
    const value = isRecord(settings) ? settings["workbench.colorTheme"] : undefined;
    return typeof value === "string" ? value : undefined;
  } catch {
    return undefined;
  }
}

function queryColorThemeData(dbPath: string): VscodeThemeData | null {
  const db = new Database(dbPath, { readonly: true });
  try {
    const row = db.query("SELECT value FROM ItemTable WHERE key = ?").get("colorThemeData") as
      | { value: string | Uint8Array }
      | null;
    if (!row) return null;
    const text = typeof row.value === "string" ? row.value : new TextDecoder().decode(row.value);
    const parsed: unknown = JSON.parse(text);
    return isRecord(parsed) ? (parsed as VscodeThemeData) : null;
  } finally {
    db.close();
  }
}

// Stays async: no failure of its own; a failed copy rejects with the original I/O error.
/**
 * Reads `colorThemeData` from a state DB, read-only. A running editor may
 * hold the DB locked; on any open/query failure the DB (plus its WAL) is
 * copied to a temp dir and read from there.
 */
export async function readStateDbColorTheme(dbPath: string): Promise<VscodeThemeData | null> {
  try {
    return queryColorThemeData(dbPath);
  } catch {
    const tempDir = await mkdtemp(join(tmpdir(), "docs-code-theme-"));
    try {
      const copyPath = join(tempDir, "state.vscdb");
      await copyFile(dbPath, copyPath);
      for (const suffix of ["-wal", "-shm"]) {
        if (existsSync(`${dbPath}${suffix}`)) await copyFile(`${dbPath}${suffix}`, `${copyPath}${suffix}`);
      }
      return queryColorThemeData(copyPath);
    } finally {
      await rm(tempDir, { recursive: true, force: true });
    }
  }
}

// Port note (S-STRUCT): EditorThemeSnapshot stays a TypeScript type: it uses the imported type VscodeThemeData.
export type EditorThemeSnapshot = {
  editor: EditorId;
  dbPath: string;
  data: VscodeThemeData;
  /** settings.json `workbench.colorTheme`, when set. */
  settingsTheme?: string | undefined;
  warnings: string[];
};

/** No editor state or stored color theme to import: the message tells the user what is missing. */
export class EditorThemeNotFound extends Data.TaggedError("EditorThemeNotFound")<{ readonly message: string }> {}

/** A theme file that cannot be read or used: the message names the file and the reason. */
export class ThemeFileError extends Data.TaggedError("ThemeFileError")<{ readonly message: string }> {}

/**
 * The active theme of `editor` (or, for `auto`, Cursor when installed,
 * else VS Code). Fails with a user-facing EditorThemeNotFound when nothing is found.
 */
export const readActiveEditorThemeEffect = Effect.fn("readActiveEditorTheme")(function* (
  from: EditorId | "auto",
  environment?: EditorEnvironment,
) {
  const candidates: EditorId[] = from === "auto" ? installedEditors(environment) : [from];
  if (candidates.length === 0) {
    return yield* new EditorThemeNotFound({
      message: `No VS Code or Cursor state found (looked for ${editorStateDbPath("cursor", environment)} and ${editorStateDbPath("vscode", environment)}).`,
    });
  }
  const editor = candidates[0];
  invariant(editor !== undefined, "readActiveEditorTheme: a non-empty candidate list has a first editor");
  const dbPath = editorStateDbPath(editor, environment);
  if (!existsSync(dbPath)) {
    return yield* new EditorThemeNotFound({ message: `${EDITOR_LABELS[editor]} state DB not found at ${dbPath}.` });
  }
  const data = yield* tryFs(() => readStateDbColorTheme(dbPath));
  if (!data) {
    return yield* new EditorThemeNotFound({
      message: `${EDITOR_LABELS[editor]} has no stored color theme yet (${dbPath} has no colorThemeData). Open the editor once, then retry.`,
    });
  }
  const warnings: string[] = [];
  const settingsTheme = yield* tryFs(() => readEditorColorThemeSetting(editor, environment));
  if (settingsTheme && data.settingsId && settingsTheme !== data.settingsId) {
    warnings.push(
      `${EDITOR_LABELS[editor]} settings.json names "${settingsTheme}" but the active theme is "${data.settingsId}" (auto light/dark switching?). Imported the active theme.`,
    );
  }
  const snapshot: EditorThemeSnapshot = { editor, dbPath, data, settingsTheme, warnings };
  return snapshot;
});

/** The Promise facade of readActiveEditorThemeEffect. */
export function readActiveEditorTheme(
  from: EditorId | "auto",
  environment?: EditorEnvironment,
): Promise<EditorThemeSnapshot> {
  return runFsPromise(readActiveEditorThemeEffect(from, environment));
}

const MAX_INCLUDE_DEPTH = 16;

/**
 * Loads a theme file, resolving `include` chains (included rules first,
 * the including file's colors override) and `tokenColors` given as a path
 * to a JSON file. An exported `colorThemeData` JSON (themeTokenColors) is
 * returned as-is. `.tmTheme` (plist) token files are not supported.
 */
export const loadThemeFileEffect: (
  path: string,
  depth?: number,
) => Effect.Effect<VscodeThemeData, ThemeFileError | FsError> = Effect.fn("loadThemeFile")(function* (
  path: string,
  depth = 0,
) {
  if (depth > MAX_INCLUDE_DEPTH) return yield* new ThemeFileError({ message: `Theme include chain too deep at ${path}.` });
  const absolute = resolve(path);
  const parsed: unknown = yield* Effect.tryPromise({
    try: async () => parseJsonc(await readFile(absolute, "utf8")),
    catch: (error) => {
      const reason = error instanceof Error ? error.message : String(error);
      return new ThemeFileError({ message: `Cannot read theme file ${absolute}: ${reason}` });
    },
  });
  if (!isRecord(parsed)) return yield* new ThemeFileError({ message: `Theme file ${absolute} is not a JSON object.` });
  const theme = parsed as VscodeThemeData & { include?: unknown; tokenColors?: unknown };
  if (Array.isArray(theme.themeTokenColors)) return theme;

  let base: VscodeThemeData = {};
  if (typeof theme.include === "string") {
    base = yield* loadThemeFileEffect(join(dirname(absolute), theme.include), depth + 1);
  }

  let ownRules: TextMateRule[] = [];
  if (Array.isArray(theme.tokenColors)) {
    ownRules = theme.tokenColors as TextMateRule[];
  } else if (typeof theme.tokenColors === "string") {
    const tokenPath = join(dirname(absolute), theme.tokenColors);
    if (!tokenPath.endsWith(".json")) {
      return yield* new ThemeFileError({
        message: `Theme ${absolute} uses a .tmTheme token file (${theme.tokenColors}); only JSON themes are supported.`,
      });
    }
    const text = yield* tryFs(() => readFile(tokenPath, "utf8"));
    const tokens = yield* trySyncFs(() => parseJsonc(text));
    ownRules = Array.isArray(tokens)
      ? (tokens as TextMateRule[])
      : isRecord(tokens) && Array.isArray(tokens.tokenColors)
        ? (tokens.tokenColors as TextMateRule[])
        : [];
  }

  // A value that neither file sets stays absent, as an unset key.
  const name = typeof theme.name === "string" ? theme.name : base.name;
  const type = typeof theme.type === "string" ? theme.type : base.type;
  const semanticHighlighting =
    typeof theme.semanticHighlighting === "boolean" ? theme.semanticHighlighting : base.semanticHighlighting;
  const loaded: VscodeThemeData = {
    ...(name !== undefined ? { name } : {}),
    ...(type !== undefined ? { type } : {}),
    tokenColors: [...(base.tokenColors ?? []), ...ownRules],
    colors: { ...(base.colors ?? {}), ...(isRecord(theme.colors) ? (theme.colors as Record<string, string>) : {}) },
    ...(semanticHighlighting !== undefined ? { semanticHighlighting } : {}),
    semanticTokenColors: {
      ...(base.semanticTokenColors ?? {}),
      ...(isRecord(theme.semanticTokenColors) ? theme.semanticTokenColors : {}),
    },
  };
  return loaded;
});

/** The Promise facade of loadThemeFileEffect. */
export function loadThemeFile(path: string, depth = 0): Promise<VscodeThemeData> {
  return runFsPromise(loadThemeFileEffect(path, depth));
}

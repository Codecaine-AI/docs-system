import { mkdir, readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";

import {
  BUILTIN_CODE_THEMES,
  DARK_PLUS_CODE_THEME,
  builtinCodeTheme,
  codeThemeListEntry,
  importVscodeTheme,
  isValidCodeThemeId,
  parseCodeTheme,
  slugifyCodeThemeId,
  type CodeTheme,
  type CodeThemeListEntry,
  type CodeThemeRole,
} from "@codecaine-ai/docs-model/code-theme";

import { atomicWriteFileEffect } from "./atomic-write";
import { loadThemeFileEffect, readActiveEditorThemeEffect, type EditorEnvironment } from "./editor-themes";
import { runFsPromise, tryFs } from "./fs-effect";
import { docsStateDirectory } from "./themes";
import { Data, Effect, Schema } from "effect"

/**
 * Code themes — the CENTRAL code style (docs-model code-theme.ts), stored
 * per machine, not per repo or page theme: one `<id>.json` file per
 * imported theme in `<codeThemesRoot>/`, by default
 * `<docs state dir>/code-themes/` — a SIBLING of the global page-theme
 * root (`<state dir>/themes/`), so code themes never list as page themes.
 * Built-ins (`dark-plus`, `light-plus`) are constants, never files; their
 * ids are reserved.
 *
 * The ACTIVE code theme — the one every workbench applies to code panes —
 * is `<codeThemesRoot>/active.json` `{ "id": "<code theme id>" }`; missing,
 * unreadable, or naming a theme that no longer exists, it is `dark-plus`.
 * The id `active` is therefore reserved too.
 *
 * Confinement: ids are strict slugs, so every path is `<root>/<slug>.json`.
 */

export const DEFAULT_ACTIVE_CODE_THEME_ID = DARK_PLUS_CODE_THEME.id;
const ACTIVE_FILE_ID = "active";

/** Ids an import or a stored file can never take: built-ins and the active pointer. */
export function isReservedCodeThemeId(id: string): boolean {
  return id === ACTIVE_FILE_ID || builtinCodeTheme(id) !== null;
}

/** `<stateDirectory>/code-themes`. */
export function codeThemesRootFor(stateDirectory: string): string {
  return join(stateDirectory, "code-themes");
}

/**
 * The machine's code-themes root for hosts and the CLI:
 * `CODECAINE_DOCS_CODE_THEMES` wins, else `<state dir>/code-themes`. Always
 * resolves (the folder is created on first import). The route factory
 * never reads the environment; hosts call this at their entry point.
 */
export function resolveCodeThemesRoot(): string {
  const explicit = process.env.CODECAINE_DOCS_CODE_THEMES;
  if (explicit) return resolve(explicit);
  return codeThemesRootFor(docsStateDirectory());
}

/** A code theme id that is not a lowercase slug. */
export class InvalidCodeThemeId extends Data.TaggedError("InvalidCodeThemeId")<{ readonly message: string }> {}
/** A code theme id that a built-in or the active pointer owns. */
export class ReservedCodeThemeId extends Data.TaggedError("ReservedCodeThemeId")<{ readonly message: string }> {}
/** writeActiveCodeTheme names a code theme that does not exist. */
export class CodeThemeNotFound extends Data.TaggedError("CodeThemeNotFound")<{ readonly message: string }> {}

export const codeThemePathEffect = Effect.fn("codeThemePath")(function* (root: string, id: string) {
  if (!isValidCodeThemeId(id)) return yield* new InvalidCodeThemeId({ message: `Invalid code theme id: ${id}` });
  return join(root, `${id}.json`);
});

/** The sync facade of codeThemePathEffect: it throws InvalidCodeThemeId for an id that is not a slug. */
export function codeThemePath(root: string, id: string): string {
  return Effect.runSync(codeThemePathEffect(root, id));
}

// Stays async: it never fails; an absent or invalid theme is null.
/** Reads one stored (non-built-in) code theme; null when absent or invalid. */
export async function readStoredCodeTheme(root: string, id: string): Promise<CodeTheme | null> {
  if (!isValidCodeThemeId(id) || isReservedCodeThemeId(id)) return null;
  try {
    return parseCodeTheme(JSON.parse(await readFile(codeThemePath(root, id), "utf8")), id);
  } catch {
    return null;
  }
}

// Stays async: it never fails; it picks a built-in or readStoredCodeTheme.
/** A built-in by id, else the stored theme (when a root is configured). */
export async function readCodeTheme(root: string | undefined, id: string): Promise<CodeTheme | null> {
  const builtin = builtinCodeTheme(id);
  if (builtin) return builtin;
  return root ? readStoredCodeTheme(root, id) : null;
}

// Stays async: it never fails; a missing folder lists the built-ins only.
/** Built-ins first, then stored themes sorted by id. */
export async function listCodeThemes(root: string | undefined): Promise<CodeThemeListEntry[]> {
  const entries = BUILTIN_CODE_THEMES.map(codeThemeListEntry);
  if (!root) return entries;
  let files: string[] = [];
  try {
    files = await readdir(root);
  } catch {
    return entries; // no folder yet — built-ins only
  }
  const stored: CodeThemeListEntry[] = [];
  for (const file of files.sort()) {
    if (!file.endsWith(".json")) continue;
    const id = file.slice(0, -".json".length);
    if (isReservedCodeThemeId(id)) continue;
    const theme = await readStoredCodeTheme(root, id);
    if (theme) stored.push(codeThemeListEntry(theme));
  }
  return [...entries, ...stored];
}

/** Writes (creates or replaces) `<root>/<id>.json`. Built-in ids are refused. */
export const writeCodeThemeEffect = Effect.fn("writeCodeTheme")(function* (root: string, theme: CodeTheme) {
  if (isReservedCodeThemeId(theme.id)) {
    return yield* new ReservedCodeThemeId({ message: `Code theme id "${theme.id}" is reserved.` });
  }
  const path = yield* codeThemePathEffect(root, theme.id);
  yield* tryFs(() => mkdir(root, { recursive: true }));
  yield* atomicWriteFileEffect(path, `${JSON.stringify(theme, null, 2)}\n`);
  return path;
});

/** The Promise facade of writeCodeThemeEffect. */
export function writeCodeTheme(root: string, theme: CodeTheme): Promise<string> {
  return runFsPromise(writeCodeThemeEffect(root, theme));
}

// Port note (S-STRUCT): ActiveCodeTheme stays a TypeScript type: it uses the imported type CodeTheme.
export type ActiveCodeTheme = { id: string; codeTheme: CodeTheme };

// Stays async: it never fails; every failure falls back to Dark+.
/**
 * The active code theme. Falls back to Dark+ when no root is configured,
 * `active.json` is missing or malformed, or it names a deleted theme.
 */
export async function readActiveCodeTheme(root: string | undefined): Promise<ActiveCodeTheme> {
  if (root) {
    try {
      const parsed: unknown = JSON.parse(await readFile(join(root, `${ACTIVE_FILE_ID}.json`), "utf8"));
      const id = parsed && typeof parsed === "object" ? (parsed as { id?: unknown }).id : undefined;
      if (typeof id === "string") {
        const codeTheme = await readCodeTheme(root, id);
        if (codeTheme) return { id, codeTheme };
      }
    } catch {
      // missing or unreadable pointer — the default applies
    }
  }
  return { id: DEFAULT_ACTIVE_CODE_THEME_ID, codeTheme: DARK_PLUS_CODE_THEME };
}

/** Points `active.json` at `id`; fails with CodeThemeNotFound when no such code theme exists. */
export const writeActiveCodeThemeEffect = Effect.fn("writeActiveCodeTheme")(function* (root: string, id: string) {
  const codeTheme = yield* tryFs(() => readCodeTheme(root, id));
  if (!codeTheme) return yield* new CodeThemeNotFound({ message: `No code theme named ${JSON.stringify(id)}.` });
  yield* tryFs(() => mkdir(root, { recursive: true }));
  yield* atomicWriteFileEffect(join(root, `${ACTIVE_FILE_ID}.json`), `${JSON.stringify({ id }, null, 2)}\n`);
  const active: ActiveCodeTheme = { id, codeTheme };
  return active;
});

/** The Promise facade of writeActiveCodeThemeEffect. */
export function writeActiveCodeTheme(root: string, id: string): Promise<ActiveCodeTheme> {
  return runFsPromise(writeActiveCodeThemeEffect(root, id));
}

export const CodeThemeImportSource = Schema.Union([Schema.Literal("cursor"), Schema.Literal("vscode"), Schema.Literal("auto"), Schema.Struct({ path: Schema.mutableKey(Schema.String) })])
export type CodeThemeImportSource = typeof CodeThemeImportSource.Type

/** Parses a CLI/API `--from` value: editor keywords, else a file path. */
export function parseCodeThemeImportSource(from: string | undefined): CodeThemeImportSource {
  if (!from || from === "auto") return "auto";
  if (from === "cursor" || from === "vscode") return from;
  if (from === "code") return "vscode";
  return { path: resolve(from) };
}

export type ImportCodeThemeOptions = {
  root: string;
  from: CodeThemeImportSource;
  id?: string | undefined;
  name?: string | undefined;
  /** Test seam for platform paths (editor discovery). */
  environment?: EditorEnvironment;
  now?: () => Date;
};

// Port note (S-STRUCT): ImportCodeThemeResult stays a TypeScript type: it uses the imported type CodeTheme.
export type ImportCodeThemeResult = {
  theme: CodeTheme;
  path: string;
  provenance: Record<CodeThemeRole, string>;
  /** Editor DB or theme file read. */
  sourcePath: string;
  /** settings.json `workbench.colorTheme`, for editor imports. */
  settingsTheme?: string | undefined;
  warnings: string[];
};

/**
 * Imports the active editor theme (or a theme file) into the central store.
 * Default id: `<editor>-<slug(label)>` (e.g. `cursor-dark-plus`), or
 * `slug(name)` for files (`-imported` appended when that is a built-in id).
 * Re-importing the same theme replaces the file.
 */
export const importCodeThemeEffect = Effect.fn("importCodeTheme")(function* (options: ImportCodeThemeOptions) {
  const importedAt = (options.now?.() ?? new Date()).toISOString();
  const name = options.name !== undefined ? { name: options.name } : {};
  let result: ReturnType<typeof importVscodeTheme>;
  let sourcePath: string;
  let settingsTheme: string | undefined;
  let warnings: string[] = [];

  if (typeof options.from === "object") {
    const data = yield* loadThemeFileEffect(options.from.path);
    const label = data.label ?? data.name ?? options.from.path.split(/[\\/]/).pop()?.replace(/\.jsonc?$/i, "") ?? "theme";
    const slug = slugifyCodeThemeId(label);
    const id = options.id ?? (isReservedCodeThemeId(slug) ? `${slug.slice(0, 55)}-imported` : slug);
    yield* validateTargetId(id);
    result = importVscodeTheme(data, {
      id,
      ...name,
      source: { editor: "file", path: options.from.path, importedAt },
    });
    sourcePath = options.from.path;
  } else {
    const snapshot = yield* readActiveEditorThemeEffect(options.from, options.environment);
    const label = snapshot.data.label ?? snapshot.data.settingsId ?? "theme";
    const id = options.id ?? `${snapshot.editor}-${slugifyCodeThemeId(label)}`.slice(0, 64);
    yield* validateTargetId(id);
    result = importVscodeTheme(snapshot.data, {
      id,
      ...name,
      source: { editor: snapshot.editor, importedAt },
    });
    sourcePath = snapshot.dbPath;
    settingsTheme = snapshot.settingsTheme;
    warnings = snapshot.warnings;
  }

  const path = yield* writeCodeThemeEffect(options.root, result.theme);
  const imported: ImportCodeThemeResult = { theme: result.theme, path, provenance: result.provenance, sourcePath, settingsTheme, warnings };
  return imported;
});

/** The Promise facade of importCodeThemeEffect: it rejects with the tagged error, whose message the routes show. */
export function importCodeTheme(options: ImportCodeThemeOptions): Promise<ImportCodeThemeResult> {
  return runFsPromise(importCodeThemeEffect(options));
}

const validateTargetId = Effect.fn("validateTargetId")(function* (id: string) {
  if (!isValidCodeThemeId(id)) {
    return yield* new InvalidCodeThemeId({ message: "Code theme id must be a lowercase slug ([a-z0-9-], max 64 chars)." });
  }
  if (isReservedCodeThemeId(id)) {
    return yield* new ReservedCodeThemeId({ message: `Code theme id "${id}" is reserved; pass a different --id.` });
  }
});

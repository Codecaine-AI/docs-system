import { existsSync } from "node:fs";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { atomicWriteFileEffect } from "./atomic-write";
import { runFsPromise, tryFs } from "./fs-effect";
import { Data, Effect, Schema } from "effect"

/**
 * Repo theme folders (docs/20-implementation/40-theming): custom themes
 * live as `themes/<id>/` directories SIBLING to the docs root —
 * `theme.json` (manifest) plus optional `components/<file>.json` token
 * files. The server treats theme content as opaque JSON: shape validation
 * and token-registry filtering happen in the workbench loader
 * (theme-folders.ts readThemeDefinition), so a hand-edited file can never
 * break the API — only the manifest's `name` is read here for listings.
 *
 * Confinement: theme ids are strict slugs (no dots, no separators), so
 * every filesystem path is a join of trusted segments under themesRoot.
 */

export const ThemeListEntry = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  name: Schema.mutableKey(Schema.String),
  global: Schema.mutableKey(Schema.optionalKey(Schema.Boolean))
})
export type ThemeListEntry = typeof ThemeListEntry.Type

export const ThemeFilePayload = Schema.Struct({
  id: Schema.mutableKey(Schema.String),
  manifest: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown))),
  components: Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Record(Schema.String, Schema.mutableKey(Schema.Unknown)))))
})
export type ThemeFilePayload = typeof ThemeFilePayload.Type

const THEME_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isValidThemeId(id: string): boolean {
  return THEME_ID_RE.test(id);
}

export function themesRootFor(docsRoot: string): string {
  return resolve(docsRoot, "..", "themes");
}

/**
 * The shared GLOBAL theme: one theme folder, outside every repo, that all
 * projects served on this machine use by default. It lives at
 * `<globalThemesRoot>/global/` with the same folder shape as repo themes.
 * The id is reserved: a repo can never list, read, or write its own
 * `themes/global/` — every access to that id goes to the global root.
 */
export const GLOBAL_THEME_ID = "global";
export const GLOBAL_THEME_NAME = "Global";

/** The docs service state directory (mirrors docs-mcp lifecycle.stateDirectory). */
export function docsStateDirectory(): string {
  return process.env.CODECAINE_DOCS_STATE_DIR || join(homedir(), ".local", "state", "codecaine-docs");
}

/** `<stateDirectory>/themes` — the folder holding `global/`. */
export function globalThemesRootFor(stateDirectory: string): string {
  return join(stateDirectory, "themes");
}

/**
 * Resolves the machine's global themes root for hosts that were not handed
 * one explicitly: `CODECAINE_DOCS_GLOBAL_THEMES` wins; otherwise the state
 * directory's `themes/` folder, but only when the state directory exists
 * (a machine without the docs service has no global theme). Hosts call this
 * at their CLI entry point; the route factory never reads the environment.
 */
export function resolveGlobalThemesRoot(): string | undefined {
  const explicit = process.env.CODECAINE_DOCS_GLOBAL_THEMES;
  if (explicit) return resolve(explicit);
  const stateDirectory = docsStateDirectory();
  return existsSync(stateDirectory) ? globalThemesRootFor(stateDirectory) : undefined;
}

/**
 * The themes root that owns `id`: the global root for the reserved id (or
 * null when no global root is configured — the id is then unavailable),
 * the repo root for everything else.
 */
export function themesRootForId(
  id: string,
  themesRoot: string,
  globalThemesRoot: string | undefined,
): string | null {
  if (id === GLOBAL_THEME_ID) return globalThemesRoot ?? null;
  return themesRoot;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function isAbsent(error: unknown): boolean {
  const code = (error as NodeJS.ErrnoException).code;
  return code === "ENOENT" || code === "ENOTDIR";
}

// Stays async: it never fails; an unreadable or invalid file is null.
/** `onUnreadable` runs when the file is there but holds no readable JSON object. */
async function readJsonFile(path: string, onUnreadable?: () => void): Promise<Record<string, unknown> | null> {
  try {
    const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
    if (isRecord(parsed)) return parsed;
  } catch (error) {
    if (isAbsent(error)) return null;
  }
  onUnreadable?.();
  return null;
}

// Stays async: it never fails; a missing folder or file is left out of the list.
/** Lists the repo's theme folders (those with a readable theme.json). */
export async function listRepoThemes(themesRoot: string): Promise<ThemeListEntry[]> {
  let entries;
  try {
    entries = await readdir(themesRoot, { withFileTypes: true });
  } catch {
    return []; // no themes/ directory yet — an empty catalogue, not an error
  }
  const themes: ThemeListEntry[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !isValidThemeId(entry.name)) continue;
    if (entry.name === GLOBAL_THEME_ID) continue; // reserved: never shadows the global theme
    const manifest = await readJsonFile(join(themesRoot, entry.name, "theme.json"));
    if (!manifest) continue;
    const name = typeof manifest.name === "string" && manifest.name.trim() ? manifest.name : entry.name;
    themes.push({ id: entry.name, name });
  }
  return themes.sort((a, b) => a.id.localeCompare(b.id));
}

// Stays async: it never fails, and it only adds the global entry to listRepoThemes.
/**
 * The full catalogue a host serves: the global theme FIRST when a global
 * root is configured (listed even before its theme.json exists, so a client
 * can offer it), then the repo themes.
 */
export async function listThemes(
  themesRoot: string,
  globalThemesRoot: string | undefined,
): Promise<ThemeListEntry[]> {
  const repo = await listRepoThemes(themesRoot);
  if (!globalThemesRoot) return repo;
  return [{ id: GLOBAL_THEME_ID, name: GLOBAL_THEME_NAME, global: true }, ...repo];
}

// Stays async: it never fails; an absent or invalid theme is null.
/** Reads one theme folder into a single wire payload; null when absent/invalid. */
export async function readRepoTheme(
  themesRoot: string,
  id: string,
): Promise<ThemeFilePayload | null> {
  return (await readThemeFolder(themesRoot, id)).theme;
}

// Stays async: it never fails; a file that cannot be read is named in `unreadable`.
/**
 * readRepoTheme plus the files that exist but cannot be read. A client that
 * will write the theme back needs them: a missing file is safe to create, an
 * unreadable one would be replaced.
 */
export async function readThemeFolder(
  themesRoot: string,
  id: string,
): Promise<{ theme: ThemeFilePayload | null; unreadable: string[] }> {
  const unreadable: string[] = [];
  if (!isValidThemeId(id)) return { theme: null, unreadable };
  const dir = join(themesRoot, id);
  const manifest = await readJsonFile(join(dir, "theme.json"), () => unreadable.push("theme.json"));
  if (!manifest) return { theme: null, unreadable };
  const components: ThemeFilePayload["components"] = {};
  let files: string[] = [];
  try {
    files = (await readdir(join(dir, "components"))).filter((file) => file.endsWith(".json"));
  } catch (error) {
    // no components/ directory — a manifest-only theme is valid
    if (!isAbsent(error)) unreadable.push("components/");
  }
  for (const file of files.sort()) {
    const componentName = file.slice(0, -".json".length);
    if (!isValidThemeId(componentName)) continue;
    const tokens = await readJsonFile(join(dir, "components", file), () => unreadable.push(`components/${file}`));
    if (tokens) components[componentName] = tokens as Record<string, unknown>;
  }
  return { theme: { id, manifest, components }, unreadable };
}

/** writeRepoTheme refuses a theme id that is not a strict slug. */
class InvalidThemeId extends Data.TaggedError("InvalidThemeId")<{ readonly message: string }> {}

/**
 * Writes (creates or replaces) a theme folder: theme.json plus one file per
 * provided component. Existing component files NOT in the payload are left
 * in place — a save is additive, deletion is a filesystem operation.
 */
const writeRepoThemeEffect = Effect.fn("writeRepoTheme")(function* (
  themesRoot: string,
  payload: ThemeFilePayload,
) {
  if (!isValidThemeId(payload.id)) return yield* new InvalidThemeId({ message: `Invalid theme id: ${payload.id}` });
  const dir = join(themesRoot, payload.id);
  yield* tryFs(() => mkdir(join(dir, "components"), { recursive: true }));
  yield* atomicWriteFileEffect(join(dir, "theme.json"), `${JSON.stringify(payload.manifest, null, 2)}\n`);
  for (const [component, tokens] of Object.entries(payload.components ?? {})) {
    if (!isValidThemeId(component)) continue;
    yield* atomicWriteFileEffect(
      join(dir, "components", `${component}.json`),
      `${JSON.stringify(tokens, null, 2)}\n`,
    );
  }
});

/** The Promise facade of writeRepoThemeEffect: it rejects with InvalidThemeId or the original I/O error. */
export function writeRepoTheme(themesRoot: string, payload: ThemeFilePayload): Promise<void> {
  return runFsPromise(writeRepoThemeEffect(themesRoot, payload));
}

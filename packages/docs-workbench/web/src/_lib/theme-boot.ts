import { Data, Effect } from "effect";
import { ApiError, GLOBAL_THEME_ID } from "../data/api";
import { getThemeEffect } from "../data/api/themes";
import { BUILTIN_THEMES, readThemeDefinition, resolveThemeChain, type ThemeDefinition, type ThemeManifest } from "../theme/theme-folders";
import type { StyleRailSettings } from "../shared/style-rail-settings";

/** A fetched theme payload could not be read or flattened. */
class ThemeReadError extends Data.TaggedError("ThemeReadError")<{ readonly cause: unknown }> {}

/** Reads and flattens a fetched payload; null when it holds no theme definition. */
const readFetchedTheme = (id: string, theme: unknown) =>
  Effect.try({
    try: () => {
      const definition = readThemeDefinition(id, theme, "repo");
      return definition ? flattenTheme(definition) : null;
    },
    catch: (cause) => new ThemeReadError({ cause }),
  });

/**
 * Resolve a theme id to its flattened definition: built-ins from the
 * compiled-in catalogue, anything else fetched from the repo's themes/
 * folder via the server. Base chains resolve against BUILT-INS only (a repo
 * theme basing on another repo theme is a documented v1 limitation).
 */
export function resolveThemeById(id: string): Promise<ThemeDefinition | null> {
  // Repo folder FIRST: the active theme folder is the durable rail authority
  // and overrides the compiled-in fallback of the same id.
  // Static exports generate data/theme.json behind this same helper. Do not
  // skip it merely because there is no live theme route: the exported repo
  // theme is still the durable authority for that build.
  return Effect.runPromise(
    getThemeEffect(id).pipe(
      Effect.flatMap(({ theme }) =>
        Effect.try({ try: () => readThemeDefinition(theme.id, theme, "repo"), catch: (cause) => new ThemeReadError({ cause }) }),
      ),
      Effect.orElseSucceed(() => null),
      Effect.map((definition) => definition ?? BUILTIN_THEMES.find((theme) => theme.id === id) ?? null),
      Effect.map((definition) => (definition ? flattenTheme(definition) : null)),
    ),
  );
}

/**
 * The shared GLOBAL theme, as it renders before anyone has saved it: stock
 * rail settings and no token files. The first rail change writes it.
 */
export function stockGlobalTheme(): ThemeDefinition {
  return {
    id: GLOBAL_THEME_ID,
    source: "builtin",
    manifest: { name: "Global", dark: false, railDefaults: {} },
    components: {},
  };
}

/**
 * Reads the shared global theme. A 404 means "not created yet": render stock
 * and let the first change create it (`writable`). Any OTHER failure also
 * renders stock but is NOT writable — a transient error must never let this
 * tab overwrite the one theme every project shares with stock-plus-one-knob.
 */
export function resolveGlobalTheme(): Promise<{ theme: ThemeDefinition; writable: boolean }> {
  return Effect.runPromise(
    getThemeEffect(GLOBAL_THEME_ID).pipe(
      Effect.flatMap(({ theme }) => readFetchedTheme(GLOBAL_THEME_ID, theme)),
      Effect.map((theme) => (theme ? { theme, writable: true } : { theme: stockGlobalTheme(), writable: false })),
      Effect.catch((error) =>
        Effect.succeed({ theme: stockGlobalTheme(), writable: error instanceof ApiError && error.status === 404 }),
      ),
    ),
  );
}

export function flattenTheme(definition: ThemeDefinition): ThemeDefinition {
  const resolved = resolveThemeChain(definition, (baseId) =>
    BUILTIN_THEMES.find((theme) => theme.id === baseId),
  );
  // resolveThemeChain deliberately flattens the runtime definition. Retain
  // the child folder's base id for write-back so editing a derived theme does
  // not silently sever its inheritance relationship.
  if (definition.manifest.base) resolved.manifest.base = definition.manifest.base;
  return resolved;
}

/**
 * The repo-side shape of the style rail's settings: one `POST /api/themes`
 * body writing `themes/<active-id>/theme.json` (+ `components/*.json`).
 *
 * The split is deliberate. Scalar knobs go in `manifest.railDefaults` —
 * that block IS the repo's style-settings file, and the loader
 * (theme-folders.ts) hands it back on every read, so it becomes the rail
 * baseline for a locked serve, a static export, or a fresh browser.
 * Per-component token overrides go out as real token FILES instead, since
 * those compile into the theme's CSS layer and reach consumers that way;
 * `railDefaults.components` is emptied so the same tokens are not persisted
 * twice under two different mechanisms.
 */
export function themeWritePayload(
  settings: StyleRailSettings,
  dark: boolean,
  themeId: string,
  activeTheme?: Pick<ThemeDefinition, "manifest" | "components">,
) {
  const { components, ...railDefaults } = settings;
  const preservedManifest: ThemeManifest = {
    ...(activeTheme?.manifest ?? {
      name: themeId === "default" ? "Default" : themeId === GLOBAL_THEME_ID ? "Global" : themeId,
    }),
  };
  delete preservedManifest.railDefaults;
  delete preservedManifest.dark;
  // A settings component is sparse: changing one token must not replace the
  // whole active component file and erase its untouched sibling tokens.
  // Only files with rail edits are included, preserving the server's
  // additive behavior for every untouched file.
  const mergedComponents = Object.fromEntries(
    Object.entries(components).map(([file, overrides]) => [
      file,
      { ...(activeTheme?.components[file] ?? {}), ...overrides },
    ]),
  );
  return {
    id: themeId,
    manifest: {
      ...preservedManifest,
      dark,
      railDefaults: { ...railDefaults, components: {} },
    },
    components: mergedComponents,
  };
}

export function applyTheme(dark: boolean) {
  document.documentElement.classList.toggle("dark", dark);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
}


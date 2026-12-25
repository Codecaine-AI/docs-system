import { Data, Effect } from "effect";
import { ApiError, GLOBAL_THEME_ID, getServeConfig } from "../data/api";
import { getThemeEffect } from "../data/api/themes";
import { projectStorage, setGlobalThemeActive, themeStorage } from "../data/project-storage";
import { applyThemeCss, BUILTIN_THEMES, readThemeDefinition, resolveThemeChain, type ThemeDefinition, type ThemeManifest } from "../theme/theme-folders";
import { setStyleRailBaseline, type StyleRailSettings } from "../shared/style-rail-settings";
import { THEME_FOLDER_KEY, THEME_STORAGE_KEY } from "./constants";
import { loadStyleRailSettings } from "./style-rail-storage";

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
 * `writable` follows resolveGlobalTheme: only a read theme or a 404 (the first
 * change creates the folder) may be written.
 */
function resolveThemeById(id: string): Promise<{ theme: ThemeDefinition | null; writable: boolean }> {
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
      Effect.map((definition) => ({ definition, writable: definition !== null })),
      Effect.catch((error) => Effect.succeed({ definition: null, writable: error instanceof ApiError && error.status === 404 })),
      Effect.map(({ definition, writable }) => {
        const theme = definition ?? BUILTIN_THEMES.find((builtin) => builtin.id === id) ?? null;
        return { theme: theme ? flattenTheme(theme) : null, writable };
      }),
    ),
  );
}

/**
 * The shared GLOBAL theme, as it renders before anyone has saved it: stock
 * rail settings and no token files. The first rail change writes it.
 */
function stockGlobalTheme(): ThemeDefinition {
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
function resolveGlobalTheme(): Promise<{ theme: ThemeDefinition; writable: boolean }> {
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

function flattenTheme(definition: ThemeDefinition): ThemeDefinition {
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


/**
 * What a theme load decided: the theme now applied (its CSS is installed and
 * its railDefaults are the rail baseline), the settings and light/dark it
 * puts in play, and the payload signature it counts as already written.
 */
export type ThemeLoad = {
  theme: ThemeDefinition | null;
  themeId: string;
  settings: StyleRailSettings;
  dark: boolean;
  /** JSON of `themeWritePayload` for the loaded look: a save with this signature is a no-op. */
  lastPersisted: string;
};

export type ThemeBoot = ThemeLoad & {
  locked: boolean;
  globalTheme: boolean;
  writable: boolean;
};

/**
 * Theme-folder boot, gated on the serve config so the locked/unlocked branch
 * is decided before any theme state applies.
 *
 * The first thing that happens either way is installing the resolved theme's
 * railDefaults as the rail BASELINE: from here on "default" means the repo
 * file, not the compiled-in stock constant. That single call is what carries
 * the repo's style settings to a locked serve, a static export, and any
 * browser that has never seen this rail.
 *
 * A repo/export theme with railDefaults is authoritative in both unlocked and
 * locked hosts. localStorage is used only when no repo-side settings exist,
 * which keeps it useful as an offline/first-frame cache without making it a
 * competing source of truth. Locked hosts always ignore it.
 */
export async function bootTheme(isStatic: boolean): Promise<ThemeBoot> {
  const { themeLocked: serverLocked, globalTheme: useGlobal } = await getServeConfig();
  // A static export is a theme CONSUMER exactly like a locked serve: the
  // exported theme is law, and no reader-side state persists.
  const locked = isStatic || serverLocked;
  // Decide the cache scope FIRST so every read below (and every later write)
  // targets the shared keys when the global theme is on. A locked host
  // persists nothing, including this flag.
  setGlobalThemeActive(useGlobal, !locked);
  // Re-read the per-project pick rather than trusting the initial state: the
  // first frame may have guessed "global" from the last visit.
  const requestedThemeId = useGlobal
    ? GLOBAL_THEME_ID
    : locked
      ? "default"
      : projectStorage.getItem(THEME_FOLDER_KEY) ?? "default";
  const cachedDark = themeStorage.getItem(THEME_STORAGE_KEY) === "dark";
  const { theme: resolved, writable } = useGlobal
    ? await resolveGlobalTheme()
    : await resolveThemeById(requestedThemeId);
  applyThemeCss(resolved);
  const themeId = resolved?.id ?? requestedThemeId;
  const baseline = setStyleRailBaseline(resolved?.manifest.railDefaults);
  const repoSettingsAreAuthoritative = resolved?.source === "repo" && resolved.manifest.railDefaults !== undefined;
  // Under the global theme the server copy is the ONLY authority (stock until
  // it exists): the shared cache just paints the first frame, and a stale
  // per-project cache is never even read.
  const settings = locked || useGlobal || repoSettingsAreAuthoritative ? baseline : loadStyleRailSettings();
  // A static site never reads the origin's cache (GitHub Pages shares one
  // origin across every project site): the export decides.
  const dark = useGlobal || isStatic
    ? resolved?.manifest.dark ?? false
    : (locked || resolved?.source === "repo") && resolved?.manifest.dark !== undefined
      ? resolved.manifest.dark
      : cachedDark;
  return {
    locked,
    globalTheme: useGlobal,
    writable,
    theme: resolved,
    themeId,
    settings,
    dark,
    lastPersisted: JSON.stringify(themeWritePayload(settings, dark, themeId, resolved ?? undefined)),
  };
}

/**
 * Live inherit (locked serves only): the primary app auto-saves rail tuning
 * to themes/default, so tab-back re-fetches and re-applies the theme. The
 * baseline is re-installed too, not just the knobs: the repo file is the
 * authority on this serve, so "default" must track it.
 */
export async function inheritTheme(globalTheme: boolean, dark: boolean): Promise<ThemeLoad> {
  const themeId = globalTheme ? GLOBAL_THEME_ID : "default";
  const { theme: resolved } = globalTheme ? await resolveGlobalTheme() : await resolveThemeById("default");
  applyThemeCss(resolved);
  const settings = setStyleRailBaseline(resolved?.manifest.railDefaults);
  const nextDark = resolved?.manifest.dark ?? dark;
  return {
    theme: resolved,
    themeId,
    settings,
    dark: nextDark,
    lastPersisted: JSON.stringify(themeWritePayload(settings, nextDark, themeId, resolved ?? undefined)),
  };
}

/**
 * Selecting a theme rebases the rail on THAT theme's saved settings: its
 * railDefaults become both the running knobs and the baseline, so the Reset
 * button and the override dots follow the selection. Null when the theme does
 * not resolve (nothing changes then).
 */
export async function selectTheme(id: string, dark: boolean): Promise<(ThemeLoad & { writable: boolean }) | null> {
  const { theme: resolved, writable } = id === GLOBAL_THEME_ID ? await resolveGlobalTheme() : await resolveThemeById(id);
  if (!resolved) return null;
  applyThemeCss(resolved);
  const settings = setStyleRailBaseline(resolved.manifest.railDefaults);
  const nextDark = resolved.manifest.dark ?? dark;
  // The global theme is chosen by the host, not remembered per project.
  if (id !== GLOBAL_THEME_ID) projectStorage.setItem(THEME_FOLDER_KEY, id);
  return {
    theme: resolved,
    themeId: id,
    settings,
    dark: nextDark,
    writable,
    lastPersisted: JSON.stringify(themeWritePayload(settings, nextDark, resolved.id, resolved)),
  };
}

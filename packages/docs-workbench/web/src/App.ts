import { Command, Component, Head, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlCommand, HtmlSubscription } from "@effect/ui/html";
import { SpectreRef } from "@codecaine-ai/docs-model/spectre-ref";
import { DocsBackend } from "@codecaine-ai/docs-viewer/client";
import { Data, Duration, Effect, Layer, Schema, Stream } from "effect";
import { DocPeekPanel } from "../../../docs-viewer/src/peek/DocPeekPanel";
import { Fragment } from "../../../docs-viewer/src/effect-ui/view";
import { GLOBAL_THEME_ID, assetUrl, getSiteConfig, getTree, saveTheme } from "./data/api";
import { SiteConfig } from "./data/api/config";
import { globalStorageKey, projectStorage } from "./data/project-storage";
import { createStandaloneDocsClient } from "./data/client";
import type { AppBoot } from "./_lib/app-boot";
import { applyLook } from "./_lib/apply-look";
import { STYLE_RAIL_COLLAPSE_KEY, THEME_STORAGE_KEY } from "./_lib/constants";
import { firstBundlePath, navigateToDoc, normalizeLegacyOverviewHash, readHashPath, ShellWindow } from "./_lib/hash-route";
import { STYLE_RAIL_STORAGE_KEY } from "./_lib/style-rail-storage";
import { bootTheme, inheritTheme, selectTheme, themeWritePayload } from "./_lib/theme-boot";
import { docTitleFromPath } from "./shared/doc-title";
import { normalizeSettings, setStyleRailBaseline, type StyleRailSettings } from "./shared/style-rail-settings";
import type { ThemeDefinition } from "./theme/theme-folders";
import {
  chooseCodeTheme,
  CodeThemeData,
  CodeThemeListData,
  CodeThemeStatus,
  codeThemeErrorText,
  importCodeTheme,
  readCodeThemes,
} from "./shared/useCodeTheme";
import { RouterShell } from "./_components/RouterShell";
import { DocsTreeData } from "./_components/RouterShell/_components/Sidebar";
import { TopbarActions } from "./_components/TopbarActions";
import { TopbarTitle } from "./_components/TopbarTitle";
import { StyleRailOverlay } from "./_components/StyleRailOverlay";
import type { ThemePickerEntry } from "./_components/StyleRailPanel/types";

export { themeWritePayload } from "./_lib/theme-boot";

/**
 * Standalone docs workbench shell: the design-system app shell
 * (_components/RouterShell) with the docs tree in its collapsible sidebar,
 * the page title and actions in its topbar, the Style rail in its inspector,
 * and the main surface — a doc workbench page (#/<bundle path>, see DocPage
 * for the edit/annotate modes). Hash-based navigation so `docs-cli serve`,
 * the static export and the Electron app deep-link from any host/subpath; the
 * light/dark toggle drives the docs theme tokens (.dark class + data-theme
 * attribute).
 *
 * Static exports (`isStatic`, the IS_STATIC build) are public reading sites:
 * the exported theme is applied as a locked consumer (nothing persists to
 * localStorage, nothing is written back), and every authoring surface is
 * absent — no style rail or its toggle, no Export button, and DocPage runs
 * read-only. The header shows the site title and repository link from
 * `data/site.json` (see getSiteConfig) instead.
 *
 * App owns the shell's state: the route, the tree, the theme boot and its
 * persistence, the code theme, and the Style inspector. Its seed props come
 * from `readAppBoot` (_lib/app-boot.ts), read before the first paint.
 */

// ---------------------------------------------------------------------------
// Lazy screens: each loads from a chunk of its own (Neon 06 first-load rule).
// ---------------------------------------------------------------------------

/** The doc page. main.ts preloads it at once, so its chunk loads beside the entry's evaluation. */
export const LazyDocPage = Component.lazy("DocPage", () => import("./_components/DocPage").then((module) => module.DocPage));

/** The Style rail: it shows only once the theme has booted on an unlocked serve. */
const LazyStyleRailPanel = Component.lazy(
  "StyleRailPanel",
  () => import("./_components/StyleRailPanel").then((module) => module.StyleRailPanel),
);

/** The PDF export dialog, opened from the topbar. */
const LazyExportDialog = Component.lazy(
  "ExportDialog",
  () => import("./_components/ExportDialog").then((module) => module.ExportDialog),
);

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

/** The rail's settings: normalized JSON, crossing as it is. */
const StyleRailSettingsData = Schema.declare(
  (value: unknown): value is StyleRailSettings => typeof value === "object" && value !== null,
);
/** A flattened theme definition, held by reference. */
const ThemeDefinitionData = Schema.declare(
  (value: unknown): value is ThemeDefinition => typeof value === "object" && value !== null,
);
/** A theme write body (`themeWritePayload`). */
const ThemePayloadData = Schema.declare(
  (value: unknown): value is ReturnType<typeof themeWritePayload> => typeof value === "object" && value !== null,
);
const ElementData = Schema.declare((value: unknown): value is HTMLElement =>
  typeof HTMLElement !== "undefined" && value instanceof HTMLElement
);
const ActiveCodeThemeData = Schema.Struct({ id: Schema.String, codeTheme: CodeThemeData });

/** App's seed props: `readAppBoot(isStatic)`. */
export const AppProps = Schema.Struct({
  /** Read-only public-site shell (the IS_STATIC build). */
  isStatic: Schema.Boolean,
  /** The page sits under a central-service project path: the sidebar title links to all projects. */
  centralProject: Schema.Boolean,
  initialPath: Schema.NullOr(Schema.String),
  initialDark: Schema.Boolean,
  initialStyleSettings: StyleRailSettingsData,
  initialThemeId: Schema.String,
  initialStyleOpen: Schema.Boolean,
  initialSidebarCollapsed: Schema.Boolean,
  sidebarShortcut: Schema.String,
});
export type AppProps = typeof AppProps.Type;

const ThemeLoadFields = {
  theme: Schema.NullOr(ThemeDefinitionData),
  themeId: Schema.String,
  settings: StyleRailSettingsData,
  dark: Schema.Boolean,
  lastPersisted: Schema.String,
};

export const AppModel = Schema.Struct({
  siteConfig: SiteConfig,
  exportOpen: Schema.Boolean,
  tree: Schema.NullOr(DocsTreeData),
  treeError: Schema.NullOr(Schema.String),
  /** The open doc: the hash route. */
  path: Schema.NullOr(Schema.String),
  sidePeekOpen: Schema.Boolean,
  dark: Schema.Boolean,
  styleSettings: StyleRailSettingsData,
  /** The machine-wide active code theme (docs-server code-themes.ts); null until (or unless) the API answers. */
  codeTheme: Schema.NullOr(CodeThemeData),
  codeThemes: CodeThemeListData,
  codeThemeActiveId: Schema.NullOr(Schema.String),
  codeThemeBusy: Schema.Boolean,
  codeThemeStatus: Schema.NullOr(CodeThemeStatus),
  /** Bumped by each code theme write: a read started before it may still carry the old theme. */
  codeThemeWriteVersion: Schema.Number,
  styleOpen: Schema.Boolean,
  /** Set while the side peek has closed an open Style inspector: closing the peek reopens it. */
  peekClosedStyle: Schema.Boolean,
  /** The topbar slot DocPage puts its page actions in. */
  topbarSlot: Schema.NullOr(ElementData),
  themeId: Schema.String,
  /**
   * `globalTheme` from GET /api/serve-config: the host serves one shared
   * theme (reserved id `global`, stored outside every repo) and EVERY project
   * renders it.
   */
  globalTheme: Schema.Boolean,
  /** False only when the global theme read failed for a reason other than "not created yet". */
  themeWritable: Schema.Boolean,
  /**
   * Serve-level theme lock (`docs-cli serve --theme-locked`): null until GET
   * /api/serve-config answers. A locked serve is a theme CONSUMER — the repo
   * default theme is law, the rail is hidden, and NOTHING persists while the
   * answer is unknown or locked.
   */
  themeLocked: Schema.NullOr(Schema.Boolean),
  /** Lock status and the active theme are two reads: the rail stays unavailable until both settle. */
  themeReady: Schema.Boolean,
  /** The active theme as loaded; its manifest and component files carry into each write. */
  activeTheme: Schema.NullOr(ThemeDefinitionData),
  /** The signature of the look the theme folder holds: a save of the same signature is skipped. */
  lastPersistedTheme: Schema.NullOr(Schema.String),
  /** No shell transition while the theme boots: the inspector must not slide in on page load. */
  booting: Schema.Boolean,
  /** Bumped when the rail baseline moves without the knobs moving, so the rail re-renders its override dots. */
  baselineVersion: Schema.Number,
});
export type AppModel = typeof AppModel.Type;

export const AppMessage = UiSchema.TaggedEnum({
  CompletedBootTheme: {
    ...ThemeLoadFields,
    locked: Schema.Boolean,
    globalTheme: Schema.Boolean,
    writable: Schema.Boolean,
  },
  CompletedInheritTheme: ThemeLoadFields,
  CompletedSelectTheme: { ...ThemeLoadFields, writable: Schema.NullOr(Schema.Boolean) },
  CompletedWaitBeforeBootTimeout: {},
  CompletedBootPaint: {},
  FocusedWindow: {},
  ChangedHash: { path: Schema.NullOr(Schema.String) },
  ChangedSharedCache: { key: Schema.NullOr(Schema.String), newValue: Schema.NullOr(Schema.String) },
  SucceededLoadTree: { tree: DocsTreeData },
  FailedLoadTree: { message: Schema.String },
  CompletedLoadSiteConfig: { config: SiteConfig },
  CompletedReadCodeThemes: {
    readVersion: Schema.Number,
    active: Schema.NullOr(ActiveCodeThemeData),
    themes: Schema.NullOr(CodeThemeListData),
  },
  SucceededChooseCodeTheme: { active: ActiveCodeThemeData },
  FailedChooseCodeTheme: { text: Schema.String },
  SucceededImportCodeTheme: { active: ActiveCodeThemeData, text: Schema.String, themes: Schema.NullOr(CodeThemeListData) },
  FailedImportCodeTheme: { text: Schema.String },
  CompletedWaitBeforeThemeSave: { payload: ThemePayloadData, signature: Schema.String },
  SucceededSaveTheme: { signature: Schema.String },
  SucceededSaveStyleToRepo: { signature: Schema.String },
  ReportedTopbarSlot: { slot: ElementData },
  ClickedStyleButton: {},
  ClickedExport: {},
  RequestedCloseStyleInspector: {},
  RequestedCloseExportDialog: {},
  RequestedStyleSettings: { settings: StyleRailSettingsData },
  RequestedDarkStyle: { dark: Schema.Boolean },
  PickedStyleTheme: { id: Schema.String },
  RequestedSaveStyleToRepo: {},
  PickedCodeTheme: { id: Schema.String },
  RequestedCodeThemeImport: {},
  OpenedPeek: {},
  ClosedPeek: {},
  RequestedNavigatePeek: { ref: SpectreRef },
});
export type AppMessage = typeof AppMessage.Type;

const Msg = AppMessage;

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/** A shell read or write that rejected. */
class ShellRequestError extends Data.TaggedError("ShellRequestError")<{ readonly cause: unknown }> {}

const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new ShellRequestError({ cause }) });

/** Loads the docs tree. With no doc in the hash yet, it lands on the first doc in the tree. */
export const LoadTree = Command.make("LoadTree", { args: {} }, () =>
  attempt(() => getTree()).pipe(
    Effect.match({
      onSuccess: ({ tree }) => {
        if (!readHashPath()) {
          const first = firstBundlePath(tree);
          if (first) navigateToDoc(first);
        }
        return Msg.SucceededLoadTree({ tree });
      },
      onFailure: ({ cause }) => Msg.FailedLoadTree({ message: cause instanceof Error ? cause.message : "Failed to load docs tree" }),
    }),
  ));

/** A static export's public-site chrome (`data/site.json`). */
const LoadSiteConfig = Command.make("LoadSiteConfig", { args: {} }, () =>
  attempt(() => getSiteConfig(true)).pipe(
    Effect.match({ onSuccess: (config) => Msg.CompletedLoadSiteConfig({ config }), onFailure: () => Component.noop }),
  ));

/** Canonicalizes a legacy overview hash after mount, keeping the render free of navigation. */
export const NormalizeHash = Command.make("NormalizeHash", { args: {} }, () =>
  Effect.sync(() => normalizeLegacyOverviewHash()).pipe(Effect.as(Component.noop)));

/** Opens a doc through the hash. */
export const NavigateToDoc = Command.make("NavigateToDoc", { args: { path: Schema.String } }, ({ path }) =>
  Effect.sync(() => navigateToDoc(path)).pipe(Effect.as(Component.noop)));

/**
 * The theme boot. A boot that fails leaves the theme unready, as on main: the
 * rail stays hidden and nothing persists.
 */
export const BootTheme = Command.make("BootTheme", { args: { isStatic: Schema.Boolean } }, ({ isStatic }) =>
  attempt(() => bootTheme(isStatic)).pipe(
    Effect.match({ onSuccess: (boot) => Msg.CompletedBootTheme(boot), onFailure: () => Component.noop }),
  ));

/** Re-reads and re-applies the theme of a locked serve. A newer read replaces an older one. */
const InheritTheme = Command.make(
  "InheritTheme",
  { args: { globalTheme: Schema.Boolean, dark: Schema.Boolean }, mode: "switch" },
  ({ globalTheme, dark }) =>
    attempt(() => inheritTheme(globalTheme, dark)).pipe(
      Effect.match({ onSuccess: (load) => Msg.CompletedInheritTheme(load), onFailure: () => Component.noop }),
    ),
);

const SelectTheme = Command.make(
  "SelectTheme",
  { args: { id: Schema.String, dark: Schema.Boolean }, mode: "switch" },
  ({ id, dark }) =>
    attempt(() => selectTheme(id, dark)).pipe(
      Effect.match({
        onSuccess: (load) => (load ? Msg.CompletedSelectTheme(load) : Component.noop),
        onFailure: () => Component.noop,
      }),
    ),
);

/** No answer from the serve still gets the shell its transitions back. */
export const WaitBeforeBootTimeout = Command.make("WaitBeforeBootTimeout", { args: {} }, () =>
  Effect.sleep(Duration.seconds(3)).pipe(Effect.as(Msg.CompletedWaitBeforeBootTimeout())));

export const ApplyLook = Command.make(
  "ApplyLook",
  {
    args: {
      dark: Schema.Boolean,
      settings: StyleRailSettingsData,
      codeTheme: Schema.NullOr(CodeThemeData),
      persist: Schema.Boolean,
    },
    mode: "switch",
  },
  ({ dark, settings, codeTheme, persist }) =>
    Effect.sync(() => applyLook(dark, settings, codeTheme, persist)).pipe(Effect.as(Component.noop)),
);

/** The debounce before an automatic theme write: each knob change restarts it. */
export const WaitBeforeThemeSave = Command.make(
  "WaitBeforeThemeSave",
  { args: { payload: ThemePayloadData, signature: Schema.String }, mode: "switch" },
  ({ payload, signature }) =>
    Effect.sleep(Duration.millis(1500)).pipe(Effect.as(Msg.CompletedWaitBeforeThemeSave({ payload, signature }))),
);

/** Writes the active theme folder. Offline/static hosts just keep the localStorage copy. */
const SaveTheme = Command.make(
  "SaveTheme",
  { args: { payload: ThemePayloadData, signature: Schema.String } },
  ({ payload, signature }) =>
    attempt(() => saveTheme(payload)).pipe(
      Effect.match({ onSuccess: () => Msg.SucceededSaveTheme({ signature }), onFailure: () => Component.noop }),
    ),
);

/**
 * Explicit "save to repo": writes the active theme now, and promotes what was
 * written to the baseline so the rail reports zero overrides. A refused write
 * (403 on a locked serve, or an offline host) must NOT move the baseline.
 */
const SaveStyleToRepo = Command.make(
  "SaveStyleToRepo",
  { args: { payload: ThemePayloadData, signature: Schema.String } },
  ({ payload, signature }) =>
    attempt(() => saveTheme(payload)).pipe(
      Effect.match({
        onSuccess: () => {
          setStyleRailBaseline(payload.manifest.railDefaults);
          return Msg.SucceededSaveStyleToRepo({ signature });
        },
        onFailure: () => Component.noop,
      }),
    ),
);

export const ReadCodeThemes = Command.make("ReadCodeThemes", { args: { readVersion: Schema.Number } }, ({ readVersion }) =>
  attempt(() => readCodeThemes()).pipe(
    Effect.match({
      onSuccess: ({ active, themes }) => Msg.CompletedReadCodeThemes({ readVersion, active, themes }),
      onFailure: () => Component.noop,
    }),
  ));

export const ChooseCodeTheme = Command.make("ChooseCodeTheme", { args: { id: Schema.String } }, ({ id }) =>
  attempt(() => chooseCodeTheme(id)).pipe(
    Effect.match({
      onSuccess: (active) => Msg.SucceededChooseCodeTheme({ active }),
      onFailure: ({ cause }) => Msg.FailedChooseCodeTheme({ text: codeThemeErrorText(cause) }),
    }),
  ));

const ImportCodeTheme = Command.make("ImportCodeTheme", { args: {} }, () =>
  attempt(() => importCodeTheme()).pipe(
    Effect.match({
      onSuccess: (result) => Msg.SucceededImportCodeTheme(result),
      onFailure: ({ cause }) => Msg.FailedImportCodeTheme({ text: codeThemeErrorText(cause) }),
    }),
  ));

/** Stores an explicit open or close of the Style inspector (the old rail's key: "true" = collapsed). */
export const StoreStyleOpen = Command.make("StoreStyleOpen", { args: { open: Schema.Boolean } }, ({ open }) =>
  Effect.sync(() => projectStorage.setItem(STYLE_RAIL_COLLAPSE_KEY, String(!open))).pipe(Effect.as(Component.noop)));

/** The topbar's Style button: every close path returns focus to it. */
const StyleButton = Html.ref("StyleButton", "button");

// ---------------------------------------------------------------------------
// Derived state
// ---------------------------------------------------------------------------

type State = { readonly model: AppModel; readonly props: AppProps };

/**
 * The Style inspector exists only where the rail did: an unlocked live serve
 * whose theme has loaded.
 */
const styleAvailable = ({ model, props }: State) => !props.isStatic && model.themeReady && model.themeLocked === false;

/**
 * The ONE place that decides whether this host may write the theme. A
 * theme-locked serve is a CONSUMER of themes/default, never an author — and
 * until the serve config answers, this serve must be ASSUMED locked. The
 * server independently refuses the POST with 403 when locked.
 */
const canAuthorTheme = (state: State) => styleAvailable(state) && state.model.themeWritable;

const writePayload = (model: AppModel) =>
  themeWritePayload(model.styleSettings, model.dark, model.themeId, model.activeTheme ?? undefined);

/** Puts `model`'s look on the document. */
const applyLookOf = (model: AppModel) =>
  ApplyLook.make({
    dark: model.dark,
    settings: model.styleSettings,
    codeTheme: model.codeTheme,
    persist: model.themeReady && model.themeLocked === false,
  });

/**
 * Every knob change updates the active theme: a debounced write of the
 * current look to the repo's themes/<active-id> folder. Never before the boot
 * seed has resolved (a fresh browser would overwrite it with stock defaults),
 * and never for the look the folder already holds.
 */
const themeSaveOf = (state: State) => {
  if (!canAuthorTheme(state) || !state.model.themeReady) return Command.interrupt(WaitBeforeThemeSave);
  const payload = writePayload(state.model);
  const signature = JSON.stringify(payload);
  if (signature === state.model.lastPersistedTheme) return Command.interrupt(WaitBeforeThemeSave);
  return WaitBeforeThemeSave.make({ payload, signature });
};

// ---------------------------------------------------------------------------
// The component
// ---------------------------------------------------------------------------

const AppDef = Html.component({
  name: "App",
  props: AppProps,
  model: AppModel,
  message: AppMessage,
  restore: false,
});

const DOCS_PROJECT_ID = "local";

export const AppNoDeps = AppDef.make({
  init: ($) => {
    const { props } = $;
    const model: AppModel = {
      siteConfig: {},
      exportOpen: false,
      tree: null,
      treeError: null,
      path: props.initialPath,
      sidePeekOpen: false,
      dark: props.initialDark,
      styleSettings: props.initialStyleSettings,
      codeTheme: null,
      codeThemes: [],
      codeThemeActiveId: null,
      codeThemeBusy: false,
      codeThemeStatus: null,
      codeThemeWriteVersion: 0,
      styleOpen: props.initialStyleOpen,
      peekClosedStyle: false,
      topbarSlot: null,
      themeId: props.initialThemeId,
      globalTheme: false,
      themeWritable: true,
      themeLocked: null,
      themeReady: false,
      activeTheme: null,
      lastPersistedTheme: null,
      booting: true,
      baselineVersion: 0,
    };
    const step = $.set(model)
      .run(applyLookOf(model))
      .run(NormalizeHash.make())
      .run(LoadTree.make())
      .run(BootTheme.make({ isStatic: props.isStatic }))
      .run(WaitBeforeBootTimeout.make());
    return props.isStatic ? step.run(LoadSiteConfig.make()) : step.run(ReadCodeThemes.make({ readVersion: 0 }));
  },
  update: ($, message) => {
    /** Moves to `next` and applies its look, then schedules (or cancels) the theme write. */
    const look = (next: AppModel) => $.set(next).run(applyLookOf(next)).run(themeSaveOf({ model: next, props: $.props }));
    const model = $.model;

    /** An explicit open or close: only stored where the inspector exists. */
    const styleOpenByUser = (open: boolean) => {
      const next = $.evolve({ peekClosedStyle: false, styleOpen: open });
      return styleAvailable($) ? next.run(StoreStyleOpen.make({ open })) : next;
    };
    const closeStyle = () =>
      styleOpenByUser(false).run(Command.asNoop(HtmlCommand.focus(StyleButton, () => null, { preventScroll: true })));

    return AppMessage.match(message, {
      CompletedBootTheme: (boot) =>
        look({
          ...model,
          themeLocked: boot.locked,
          globalTheme: boot.globalTheme,
          themeWritable: boot.writable,
          activeTheme: boot.theme,
          themeId: boot.themeId,
          lastPersistedTheme: boot.lastPersisted,
          styleSettings: boot.settings,
          dark: boot.dark,
          themeReady: true,
        }).run(HtmlCommand.waitForPaint(() => Msg.CompletedBootPaint())),
      CompletedInheritTheme: (load) =>
        look({
          ...model,
          activeTheme: load.theme,
          styleSettings: load.settings,
          dark: load.dark,
          lastPersistedTheme: load.lastPersisted,
        }),
      CompletedSelectTheme: (load) =>
        look({
          ...model,
          activeTheme: load.theme,
          themeWritable: load.writable ?? model.themeWritable,
          styleSettings: load.settings,
          dark: load.dark,
          themeId: load.themeId,
          lastPersistedTheme: load.lastPersisted,
        }),
      CompletedWaitBeforeBootTimeout: () =>
        model.booting ? $.run(HtmlCommand.waitForPaint(() => Msg.CompletedBootPaint())) : model,
      CompletedBootPaint: () => (model.booting ? $.evolve({ booting: false }).run(Command.interrupt(WaitBeforeBootTimeout)) : model),
      FocusedWindow: () => {
        // Static exports are immutable: nothing upstream can change to inherit.
        if ($.props.isStatic) return model;
        const read = $.run(ReadCodeThemes.make({ readVersion: model.codeThemeWriteVersion }));
        return model.themeLocked === true
          ? read.run(InheritTheme.make({ globalTheme: model.globalTheme, dark: model.dark }))
          : read;
      },
      ChangedHash: ({ path }) => $.evolve({ path }),
      ChangedSharedCache: ({ key, newValue }) => {
        // Another tab (any project on this origin) changed the global theme's
        // shared cache: follow it without a reload, and record the value as
        // already persisted so this tab does not echo that tab's POST.
        if (newValue === null) return model;
        let settings = model.styleSettings;
        let dark = model.dark;
        if (key === globalStorageKey(STYLE_RAIL_STORAGE_KEY)) {
          const parsed = parseSettings(newValue);
          if (!parsed) return model;
          settings = parsed;
        } else if (key === globalStorageKey(THEME_STORAGE_KEY)) {
          dark = newValue === "dark";
        } else {
          return model;
        }
        return look({
          ...model,
          styleSettings: settings,
          dark,
          lastPersistedTheme: JSON.stringify(
            themeWritePayload(settings, dark, GLOBAL_THEME_ID, model.activeTheme ?? undefined),
          ),
        });
      },
      SucceededLoadTree: ({ tree }) => $.evolve({ tree }),
      FailedLoadTree: ({ message: text }) => $.evolve({ treeError: text }),
      CompletedLoadSiteConfig: ({ config }) => $.evolve({ siteConfig: config }),
      CompletedReadCodeThemes: ({ readVersion, active, themes }) => {
        const fresh = active !== null && readVersion === model.codeThemeWriteVersion;
        const next: AppModel = {
          ...model,
          ...(fresh ? { codeTheme: active.codeTheme, codeThemeActiveId: active.id } : {}),
          ...(themes ? { codeThemes: themes } : {}),
        };
        return fresh ? look(next) : $.set(next);
      },
      PickedCodeTheme: ({ id }) => $.evolve({ codeThemeBusy: true, codeThemeStatus: null }).run(ChooseCodeTheme.make({ id })),
      SucceededChooseCodeTheme: ({ active }) =>
        look({
          ...model,
          codeThemeWriteVersion: model.codeThemeWriteVersion + 1,
          codeTheme: active.codeTheme,
          codeThemeActiveId: active.id,
          codeThemeBusy: false,
        }),
      FailedChooseCodeTheme: ({ text }) => $.evolve({ codeThemeBusy: false, codeThemeStatus: { kind: "error", text } }),
      RequestedCodeThemeImport: () => $.evolve({ codeThemeBusy: true, codeThemeStatus: null }).run(ImportCodeTheme.make()),
      SucceededImportCodeTheme: ({ active, text, themes }) =>
        look({
          ...model,
          codeThemeWriteVersion: model.codeThemeWriteVersion + 1,
          codeTheme: active.codeTheme,
          codeThemeActiveId: active.id,
          codeThemeBusy: false,
          codeThemeStatus: { kind: "ok", text },
          ...(themes ? { codeThemes: themes } : {}),
        }),
      FailedImportCodeTheme: ({ text }) => $.evolve({ codeThemeBusy: false, codeThemeStatus: { kind: "error", text } }),
      CompletedWaitBeforeThemeSave: ({ payload, signature }) => $.run(SaveTheme.make({ payload, signature })),
      SucceededSaveTheme: ({ signature }) => $.evolve({ lastPersistedTheme: signature }),
      SucceededSaveStyleToRepo: ({ signature }) =>
        $.evolve({ lastPersistedTheme: signature, baselineVersion: (version) => version + 1 }),
      ReportedTopbarSlot: ({ slot }) => $.evolve({ topbarSlot: slot }),
      ClickedStyleButton: () => (model.styleOpen ? closeStyle() : styleOpenByUser(true)),
      ClickedExport: () => $.evolve({ exportOpen: true }),
      RequestedCloseStyleInspector: closeStyle,
      RequestedCloseExportDialog: () => $.evolve({ exportOpen: false }),
      RequestedStyleSettings: ({ settings }) => look({ ...model, styleSettings: settings }),
      RequestedDarkStyle: ({ dark }) => look({ ...model, dark }),
      PickedStyleTheme: ({ id }) => $.run(SelectTheme.make({ id, dark: model.dark })),
      RequestedSaveStyleToRepo: () => {
        if (!canAuthorTheme($)) return model;
        const payload = writePayload(model);
        return $.run(Command.interrupt(WaitBeforeThemeSave))
          .run(SaveStyleToRepo.make({ payload, signature: JSON.stringify(payload) }));
      },
      // The side peek and the Style inspector share the right edge: opening a
      // peek closes an open Style inspector without storing that (as the peek
      // already hides the AI dock), and closing the peek reopens it.
      OpenedPeek: () =>
        model.styleOpen
          ? $.evolve({ sidePeekOpen: true, peekClosedStyle: true, styleOpen: false })
          : $.evolve({ sidePeekOpen: true }),
      ClosedPeek: () =>
        model.peekClosedStyle
          ? $.evolve({ sidePeekOpen: false, peekClosedStyle: false, styleOpen: true })
          : $.evolve({ sidePeekOpen: false }),
      // "source" refs have no navigation target in the workbench yet.
      RequestedNavigatePeek: ({ ref }) => (ref.kind === "doc" ? $.run(NavigateToDoc.make({ path: ref.path })) : model),
    });
  },
  subscriptions: ({ model, props }) => [
    !props.isStatic && HtmlSubscription.onWindow("focus", Msg.FocusedWindow()),
    Subscription.make("hashchange", null, () =>
      Stream.unwrap(Effect.gen(function*() {
        const shellWindow = yield* ShellWindow;
        return shellWindow.hashPaths.pipe(Stream.map((path) => Msg.ChangedHash({ path })));
      }))),
    model.globalTheme && model.themeReady && model.themeLocked === false &&
    Subscription.make("storage", null, () =>
      Stream.unwrap(Effect.gen(function*() {
        const shellWindow = yield* ShellWindow;
        return shellWindow.storageChanges.pipe(
          Stream.map(({ key, newValue }) => Msg.ChangedSharedCache({ key, newValue })),
        );
      }))),
  ],
  // Layout rule 10: the topbar h1 and the window title name the same page. A
  // static export keeps its site title as the window title.
  head: ({ model, props }) => [
    Head.title(props.isStatic ? model.siteConfig.title ?? "Docs" : model.path ? docTitleFromPath(model.path) : "Docs"),
  ],
  view: (h, model) => {
    const state = { model, props: h.props };
    const { isStatic } = h.props;
    const available = styleAvailable(state);
    const canAuthor = canAuthorTheme(state);
    // The picker shows ONE theme: the shared Global theme when the host serves
    // it (or when a static export snapshotted it), otherwise the repo's Default.
    const themes: ReadonlyArray<ThemePickerEntry> = model.globalTheme || model.themeId === GLOBAL_THEME_ID
      ? [{ id: GLOBAL_THEME_ID, name: "Global", source: "global" }]
      : [{ id: "default", name: "Default", source: "builtin" }];
    const appName = model.siteConfig.title
      ? h.span.attr("data-docs-site-title", "").children(model.siteConfig.title)
      : h.props.centralProject
        ? h.a.attrs({ href: "/", title: "All documentation projects" }).children("Docs · Projects")
        : "Docs";

    return Fragment(h, {
      slots: {
        children: [
          // The style engine's root (.docs-style-shell: the softening effects)
          // wraps the whole shell so its knobs reach the sidebar, topbar and
          // inspector too.
          h.div
            .key("shell")
            .attrs({ class: "docs-style-shell docs-app", "data-docs-booting": model.booting ? "" : undefined })
            .children(
              RouterShell(h, {
                props: {
                  tree: model.tree,
                  treeError: model.treeError,
                  selectedPath: model.path,
                  isStatic,
                  persistSidebar: model.themeReady && model.themeLocked === false,
                  initialCollapsed: h.props.initialSidebarCollapsed,
                  shortcut: h.props.sidebarShortcut,
                  // The Style rail is the one inspector: the chrome panel this
                  // host persists. Hidden entirely on a theme-locked serve or
                  // a static export (the rail IS the authoring surface).
                  inspector: available ? { title: "Style", open: model.styleOpen } : null,
                },
                onEmit: { RequestedCloseInspector: () => Msg.RequestedCloseStyleInspector() },
                // Slot content is passed as lists, as docs-viewer's hosts do: a
                // bare element builder makes the slot types too deep to check.
                slots: {
                  appName: [appName],
                  title: TopbarTitle(h, { path: model.path, siteTitle: model.siteConfig.title }),
                  actions: TopbarActions(h, {
                    isStatic,
                    siteConfig: model.siteConfig,
                    styleAvailable: available,
                    styleButton: StyleButton,
                    styleOpen: model.styleOpen,
                    sidePeekOpen: model.sidePeekOpen,
                    exportReady: model.tree !== null,
                    onTopbarSlot: (slot) => Msg.ReportedTopbarSlot({ slot }),
                    onStyle: Msg.ClickedStyleButton(),
                    onExport: Msg.ClickedExport(),
                  }),
                  inspector: available
                    ? [h.div.class("docs-style-inspector").children(
                      LazyStyleRailPanel(h, {
                        props: {
                          settings: model.styleSettings,
                          dark: model.dark,
                          themes,
                          activeThemeId: model.themeId,
                          canSaveStyleToRepo: canAuthor,
                          ...(model.globalTheme ? { saveStyleLabel: "Save global style" } : {}),
                          codeTheme: {
                            themes: model.codeThemes,
                            activeId: model.codeThemeActiveId,
                            busy: model.codeThemeBusy,
                            status: model.codeThemeStatus,
                          },
                          baselineVersion: model.baselineVersion,
                        },
                        onEmit: {
                          RequestedSettings: ({ settings }) => Msg.RequestedStyleSettings({ settings }),
                          RequestedDark: ({ dark }) => Msg.RequestedDarkStyle({ dark }),
                          PickedTheme: ({ id }) => Msg.PickedStyleTheme({ id }),
                          RequestedSaveStyleToRepo: () => Msg.RequestedSaveStyleToRepo(),
                          PickedCodeTheme: ({ id }) => Msg.PickedCodeTheme({ id }),
                          RequestedCodeThemeImport: () => Msg.RequestedCodeThemeImport(),
                        },
                      }),
                    )]
                    : null,
                  children: [h.div.class("docs-workspace flex min-h-0").children(
                    h.div.class("flex min-h-0 min-w-0 flex-1 flex-col").children(
                      model.path
                        ? LazyDocPage(h, {
                          props: {
                            path: model.path,
                            isStatic,
                            sidePeekOpen: model.sidePeekOpen,
                            alignment: model.styleSettings.layout.alignment,
                            topbarActionsTarget: model.topbarSlot,
                            colorScheme: model.dark ? "dark" : "light",
                          },
                        })
                        : h.div
                          .class("flex h-full items-center justify-center p-8 text-ui-lg text-muted-foreground")
                          .children("Select a doc from the tree"),
                    ),
                    // Side-peek push drawer: a self-contained width-animated
                    // flex sibling (collapsed to w-0 when closed) docked
                    // against the doc content. It listens for
                    // spectre:doc-reference-navigate itself; the host only
                    // supplies navigation + asset resolution. Only the panel
                    // knows the peeked doc's bundle path, so bundle-relative
                    // (`./assets/...`) canonicalization happens viewer-side.
                    DocPeekPanel(h, {
                      props: { projectId: DOCS_PROJECT_ID, resolveAssetSrc: assetUrl },
                      onEmit: {
                        Opened: () => Msg.OpenedPeek(),
                        Closed: () => Msg.ClosedPeek(),
                        RequestedNavigate: ({ ref }) => Msg.RequestedNavigatePeek({ ref }),
                      },
                    }),
                  )],
                },
              }),
            ),
          StyleRailOverlay(h, { key: "overlay", props: { settings: model.styleSettings, dark: model.dark } }),
          !isStatic && model.exportOpen && model.tree
            ? LazyExportDialog(h, {
              key: "export",
              props: { tree: model.tree, currentPath: model.path },
              onEmit: { RequestedClose: () => Msg.RequestedCloseExportDialog() },
            })
            : null,
        ],
      },
    });
  },
});

function parseSettings(raw: string): StyleRailSettings | null {
  try {
    return normalizeSettings(JSON.parse(raw));
  } catch {
    return null;
  }
}

/**
 * The shell with its Layers: the host's DocsClient (DocsBackend, which the
 * side peek's loader reads) and the window events it follows.
 */
export const App = AppNoDeps.pipe(
  Component.provide(Layer.mergeAll(ShellWindow.layer, DocsBackend.layer(createStandaloneDocsClient()))),
);

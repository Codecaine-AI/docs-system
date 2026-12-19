import { Command, Component, Mount, Subscription, UiSchema } from "@effect/ui";
import { Html, HtmlSubscription } from "@effect/ui/html";
import type { DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { Data, Effect, Layer, Queue, Schema, Stream } from "effect";
import type { DocsClient } from "../client";
import { Fragment } from "../effect-ui/view";
import {
  DocEditorSession,
  NodeViewLayer,
  saveStateOf,
  type DocEditorHost,
  type DocEditorSessionReport,
} from "./doc-editor-session";
import { DocEditorRegistry } from "./editor-registry";
import { CLOSED_LINK_EDITOR, LinkEditorData, LinkEditorPopover } from "./menus/link-editor";
import {
  CLOSED_REFERENCE_MENTION,
  InsertReference,
  loadReferencePickerEntries,
  pickedRow,
  ReferenceMentionData,
  ReferencePicker,
  ReferencePickerEntryData,
  referencePickerRows,
  type ReferencePickerEntry,
} from "./menus/reference-node";
import { CLOSED_SLASH_MENU, SlashMenuData, SlashMenuPopover } from "./menus/SlashMenu";
import { DocEditorNodeViewContext } from "./views/node-view-context";
import { docPlaceId } from "../render/descriptor-helpers";

export type { DocEditorHost, DocEditorSaveState } from "./doc-editor-session";

/**
 * M4 full block editor (Checkpoint 8, TG8.3) — composes schema.ts's PM node
 * types, node-views.ts's atom node views, SlashMenu.ts, input-rules.ts,
 * reference-node.ts's mention/reference extensions, and convert.ts's
 * doc.json <-> PM bridge into a single tiptap editor that REPLACES
 * DocBlockRenderer's interim per-block textarea flow (TG5.2) wholesale.
 *
 * The tiptap Editor runs in the AttachDocEditor Mount: one Editor per Mount,
 * created when the Mount starts and destroyed when its Scope closes, with its
 * save loop (doc-editor-session.ts). The component's Model keeps what the
 * chrome draws: the save state, and the open menu of the slash command, the
 * link editor and the `@` reference picker. The editor's transactions never
 * go through the runtime; the session reports to the Model only when one of
 * those changed.
 */

// ---------------------------------------------------------------------------
// Props: data the host hands the editor
// ---------------------------------------------------------------------------

// The props below are host data that the Mount reads by reference, so each one
// compares by identity: a new document object is a reload (or our own save
// reflected back), even when its content is equal.
const byIdentity = <A>(is: (value: unknown) => value is A) => {
  const declared = Schema.declare(is);
  return Schema.overrideToEquivalence<typeof declared>(() => (a, b) => a === b)(declared);
};

// A validated doc.json document: JSON data already, checked here at the top level only.
const DocDocumentData = byIdentity(
  (value: unknown): value is DocDocument =>
    typeof value === "object" && value !== null &&
    typeof (value as DocDocument).id === "string" &&
    typeof (value as DocDocument).root === "string" &&
    typeof (value as DocDocument).blocks === "object" && (value as DocDocument).blocks !== null,
);
const BlockIdSet = byIdentity((value: unknown): value is ReadonlySet<string> => value instanceof Set);
const DocsClientData = byIdentity((value: unknown): value is DocsClient =>
  typeof value === "object" && value !== null && typeof (value as DocsClient).getDocsTree === "function"
);
const DocEditorHostData = byIdentity((value: unknown): value is DocEditorHost =>
  typeof value === "object" && value !== null && typeof (value as DocEditorHost).applyOps === "function"
);

/** What the session follows: the AttachDocEditor Mount's args. */
const SessionFields = {
  document: DocDocumentData,
  projectId: Schema.NullOr(Schema.String),
  documentPath: Schema.NullOr(Schema.String),
  /**
   * Notion-style always-editable mode: hides the Save button row and saves
   * automatically on a debounce. Off by default — hosts with an explicit
   * Save flow keep it.
   */
  autoSave: Schema.Boolean,
  /** Debounce idle delay for `autoSave` (default 1s). */
  autoSaveDelayMs: Schema.NullOr(Schema.Number),
  /**
   * Block ids to mark with the transient `data-docs-changed` flash (SSE
   * change highlights). Rendered as a ProseMirror node decoration because
   * host-set DOM attributes don't survive inside the editor — PM's DOM
   * observer treats them as drift and strips them (see changed-flash.ts).
   */
  changedBlockIds: Schema.NullOr(BlockIdSet),
  /** The host's canvas, sequence, asset and app-embed wiring for the node views. Keep its identity while nothing changes. */
  context: DocEditorNodeViewContext,
  /** The host's DocsClient: draft locks and the `@` picker's docs tree. Null when standalone. */
  client: Schema.NullOr(DocsClientData),
  /** The save route and the optional seams (doc-editor-session.ts `DocEditorHost`). Keep its identity stable. */
  host: DocEditorHostData,
  /**
   * Locked: the editor is not editable and refuses every change to the doc, while links, embeds,
   * selection and copy work. It switches in place, with no remount. Absent: unlocked.
   */
  locked: Schema.optionalKey(Schema.Boolean),
};

export const DocEditorProps = Schema.Struct({
  ...SessionFields,
  /** Whether the stale banner offers "Reload doc" (`RequestedReload`). */
  canReload: Schema.Boolean,
});
export type DocEditorProps = typeof DocEditorProps.Type;

// ---------------------------------------------------------------------------
// Model, messages and events
// ---------------------------------------------------------------------------

const SaveSnapshotData = Schema.Struct({
  dirty: Schema.Boolean,
  saving: Schema.Boolean,
  saveError: Schema.NullOr(Schema.Struct({ stale: Schema.Boolean, message: Schema.String })),
  lockConflict: Schema.NullOr(Schema.Struct({ sessionId: Schema.String, acquiredAt: Schema.String, expiresAt: Schema.String })),
  keptDraft: Schema.Boolean,
});
type SaveSnapshotData = typeof SaveSnapshotData.Type;

const LoadStatus = Schema.Literals(["loading", "error"]);

/** The `@` picker's tree loads, by the client and project they were for. */
const ReferencePickerModel = Schema.Struct({
  loaded: Schema.NullOr(Schema.Struct({
    client: Schema.Number,
    projectId: Schema.String,
    entries: Schema.Array(ReferencePickerEntryData),
    at: Schema.Number,
  })),
  load: Schema.NullOr(Schema.Struct({ client: Schema.Number, projectId: Schema.String, status: LoadStatus })),
  selectedIndex: Schema.Number,
});
type ReferencePickerModel = typeof ReferencePickerModel.Type;

export const DocEditorModel = Schema.Struct({
  /** The session id of the Mount's editor, once it exists. */
  session: Schema.NullOr(Schema.String),
  save: SaveSnapshotData,
  slash: SlashMenuData,
  link: LinkEditorData,
  mention: ReferenceMentionData,
  picker: ReferencePickerModel,
});
export type DocEditorModel = typeof DocEditorModel.Type;

const PickerSource = { client: Schema.Number, projectId: Schema.String };

export const DocEditorMessage = UiSchema.TaggedEnum({
  AttachedEditor: { session: Schema.String },
  ChangedSaveState: { save: SaveSnapshotData },
  ChangedMenus: { slash: SlashMenuData, link: LinkEditorData, mention: ReferenceMentionData },
  ClickedSave: {},
  ClickedReloadDoc: {},
  ClickedUseDraft: {},
  ClickedDiscardDraft: {},
  PressedSaveShortcut: {},
  BlurredWindow: {},
  HidPage: {},
  CompletedKeepDraftForReload: {},
  StartedReferenceLoad: PickerSource,
  LoadedReferenceEntries: { ...PickerSource, entries: Schema.Array(ReferencePickerEntryData), at: Schema.Number },
  FailedReferenceLoad: PickerSource,
  PressedPickerKey: { key: Schema.String },
  PickedReference: { index: Schema.Number },
});
export type DocEditorMessage = typeof DocEditorMessage.Type;

export const DocEditorSaveStateData = Schema.Literals(["saved", "dirty", "saving", "error"]);

export const DocEditorEvents = UiSchema.TaggedEnum({
  /** Every save-state change, so an autoSave host can render its own indicator (and gate SSE-driven refreshes on "saved"). */
  SaveStateChanged: { state: DocEditorSaveStateData },
  /** The stale banner's "Reload doc": the host reloads the bundle. The draft was set aside first. */
  RequestedReload: {},
});
export type DocEditorEvents = typeof DocEditorEvents.Type;

const reportMessage = (report: DocEditorSessionReport): DocEditorMessage =>
  report._tag === "SaveState"
    ? DocEditorMessage.ChangedSaveState({ save: report.save })
    : DocEditorMessage.ChangedMenus(report.menus);

// ---------------------------------------------------------------------------
// The Mount: the tiptap Editor and its session
// ---------------------------------------------------------------------------

/**
 * Creates the tiptap Editor in its element, with its save session, and
 * registers it for the Commands and menus. The props reach the session as the
 * Mount's args, without rebuilding the editor. It reports the session id
 * first, then each save-state and menu change. The Scope's close flushes and
 * destroys the session.
 */
export const AttachDocEditor = Mount.makeStream(
  "AttachDocEditor",
  { args: SessionFields },
  (node: HTMLElement, args, changes) =>
    Stream.callback<DocEditorMessage, never, DocEditorRegistry>(Effect.fnUntraced(function*(queue) {
      const registry = yield* DocEditorRegistry;
      const nodeViewLayer = yield* NodeViewLayer;
      const session = yield* Effect.acquireRelease(
        Effect.sync(() =>
          new DocEditorSession(node, args, nodeViewLayer, (report) => Queue.offerUnsafe(queue, reportMessage(report)))
        ),
        (session) => Effect.sync(() => session.destroy()),
      );
      yield* Effect.acquireRelease(
        Effect.sync(() => registry.set(session.id, session)),
        () => Effect.sync(() => registry.delete(session.id)),
      );
      Queue.offerUnsafe(queue, DocEditorMessage.AttachedEditor({ session: session.id }));
      yield* Stream.runForEach(changes, (next) => Effect.sync(() => session.update(next))).pipe(Effect.forkScoped);
    })),
);

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const SessionAction = Schema.Literals(["save", "flush-on-focus-loss", "use-draft", "discard-draft"]);

const sessionOf = (registry: Map<string, unknown>, session: string): DocEditorSession | undefined => {
  const found = registry.get(session);
  return found instanceof DocEditorSession ? found : undefined;
};

/** Runs one save-loop action of a session: save now, flush on focus loss, or restore or drop the set-aside draft. */
export class RunEditorSession extends Command.Service<RunEditorSession>()("DocEditor/RunEditorSession", {
  args: { session: Schema.String, action: SessionAction },
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const registry = yield* DocEditorRegistry;
      return ({ session, action }) =>
        Effect.sync(() => {
          const found = sessionOf(registry, session);
          if (found === undefined) return;
          if (action === "save") return void found.save();
          if (action === "flush-on-focus-loss") return found.flushOnFocusLoss();
          if (action === "use-draft") return found.useKeptDraft();
          found.discardKeptDraft();
        });
    }),
  );
}

/** Sets the draft aside before the host reloads the doc, so the fresh page does not replace it. */
export class KeepDraftForReload extends Command.Service<KeepDraftForReload>()("DocEditor/KeepDraftForReload", {
  args: { session: Schema.String },
  success: DocEditorMessage,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function*() {
      const registry = yield* DocEditorRegistry;
      return ({ session }) =>
        Effect.sync(() => {
          sessionOf(registry, session)?.keepDraftForReload();
          return DocEditorMessage.CompletedKeepDraftForReload();
        });
    }),
  );
}

// ---------------------------------------------------------------------------
// The `@` picker's docs tree
// ---------------------------------------------------------------------------

/** A picker that stays open keeps its entries; reopening after this long refetches them. */
const TREE_MAX_AGE_MS = 30_000;
const NO_ENTRIES: ReadonlyArray<ReferencePickerEntry> = [];

// A number per DocsClient, so the Model and a Subscription key can name the
// client a load was for. A WeakMap: a client the host drops is not kept.
const clientNumbers = new WeakMap<DocsClient, number>();
let lastClientNumber = 0;
/** The number the editor's Model names a DocsClient by. */
export const clientNumber = (client: DocsClient): number => {
  let known = clientNumbers.get(client);
  if (known === undefined) clientNumbers.set(client, (known = ++lastClientNumber));
  return known;
};

class ReferenceTreeLoadFailed extends Data.TaggedError("ReferenceTreeLoadFailed")<{ readonly cause: unknown }> {}

/**
 * Loads the docs tree for the picker, unless the entries for this client and
 * project are younger than 30 s. Its key names the client, the project and
 * the age of the entries, so a new client or project, or fresh entries,
 * starts a new load and interrupts the old one, which aborts its request and
 * drops its late result.
 */
const loadReferenceEntries = (client: DocsClient, projectId: string, cachedAt: number | null) => {
  const source = { client: clientNumber(client), projectId };
  return Subscription.make(
    `reference-entries/${source.client}/${projectId}/${cachedAt ?? "none"}`,
    Stream.unwrap(Effect.sync(() => {
      if (cachedAt !== null && Date.now() - cachedAt < TREE_MAX_AGE_MS) return Stream.empty;
      return Stream.concat(
        Stream.make(DocEditorMessage.StartedReferenceLoad(source)),
        Stream.fromEffect(
          Effect.tryPromise({
            try: (signal) => loadReferencePickerEntries(client, projectId, signal),
            catch: (cause) => new ReferenceTreeLoadFailed({ cause }),
          }).pipe(
            Effect.match({
              onSuccess: (entries) => DocEditorMessage.LoadedReferenceEntries({ ...source, entries, at: Date.now() }),
              onFailure: () => DocEditorMessage.FailedReferenceLoad(source),
            }),
          ),
        ),
      );
    })),
  );
};

/** The picker's entries and status for the current client and project. A load for another one shows nothing. */
const pickerView = (picker: ReferencePickerModel, client: DocsClient | null, projectId: string | null) => {
  const current = client === null || projectId === null ? null : { client: clientNumber(client), projectId };
  const isCurrent = (source: { readonly client: number; readonly projectId: string } | null) =>
    source !== null && current !== null && source.client === current.client && source.projectId === current.projectId;
  const loaded = isCurrent(picker.loaded) ? picker.loaded : null;
  return {
    loaded,
    entries: loaded?.entries ?? NO_ENTRIES,
    status: loaded !== null ? "ready" as const : isCurrent(picker.load) ? picker.load!.status : "ready" as const,
  };
};

const PICKER_KEYS = new Set(["ArrowDown", "ArrowUp", "Enter", "Tab"]);

/** The InsertReference of picker row `index`, or null past the last row or before the editor exists. */
const pickCommand = (model: DocEditorModel, props: DocEditorProps, index: number) => {
  const { entries } = pickerView(model.picker, props.client, props.projectId);
  const picked = pickedRow(entries, model.mention.query, index);
  if (picked === undefined || model.session === null) return null;
  const { from, to } = model.mention;
  return InsertReference.make({ session: model.session, from, to, ref: picked.ref, label: picked.label });
};

/** The RunEditorSession of an action, or null before the editor exists. */
const sessionCommand = (model: DocEditorModel, action: typeof SessionAction.Type) =>
  model.session === null ? null : RunEditorSession.make({ session: model.session, action });

// ---------------------------------------------------------------------------
// The view
// ---------------------------------------------------------------------------

const BANNER = "mb-2 rounded-[var(--radius)] border border-destructive/30 bg-destructive/5 p-2 text-[length:var(--ds-font-size-ui-xs)] text-destructive";
const DRAFT_BUTTON = "rounded-[var(--radius)] border border-border px-1.5 py-0.5 font-medium hover:bg-muted";

const SaveRow = <M>(h: Html.H<M>, save: SaveSnapshotData, onSave: M) =>
  h.div.key("save-row").class("mb-2 flex items-center justify-between gap-3").children(
    h.div.class("flex items-center gap-2 text-[length:var(--ds-font-size-ui-xs)] text-muted-foreground").children(
      save.dirty
        ? h.span
          .attrs({ "data-doc-editor-dirty": "true", title: "Unsaved changes" })
          .class("inline-flex h-1.5 w-1.5 rounded-full bg-status-warning")
        : null,
      save.dirty ? "Unsaved changes" : "Saved",
    ),
    h.button
      .attr("type", "button")
      .disabled(save.saving || !save.dirty || save.lockConflict !== null)
      .class("rounded-[var(--radius)] border border-primary bg-primary/10 px-2 py-1 text-[length:var(--ds-font-size-ui-xs)] font-medium text-primary hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-50")
      .on("click", onSave)
      .children(save.saving ? "Saving..." : "Save"),
  );

const DocEditorContentDef = Html.component({
  name: "DocEditorContent",
  props: DocEditorProps,
  model: DocEditorModel,
  message: DocEditorMessage,
  events: DocEditorEvents,
});

const INITIAL_SAVE: SaveSnapshotData = { dirty: false, saving: false, saveError: null, lockConflict: null, keptDraft: false };

/**
 * The editor without its root element: the save row and banners, the editor's
 * element, and the open menu. `DocEditor` puts it in its
 * `<div data-doc-editor-root>`.
 */
export const DocEditorContentNoDeps = DocEditorContentDef.make({
  init: () => ({
    session: null,
    save: INITIAL_SAVE,
    slash: CLOSED_SLASH_MENU,
    link: CLOSED_LINK_EDITOR,
    mention: CLOSED_REFERENCE_MENTION,
    picker: { loaded: null, load: null, selectedIndex: 0 },
  }),
  update: {
    // The first report: an editor that exists reports "saved".
    AttachedEditor: ($, { session }) =>
      $.evolve({ session }).emit(DocEditorEvents.SaveStateChanged({ state: saveStateOf($.model.save) })),
    ChangedSaveState: ($, { save }) => {
      const state = saveStateOf(save);
      const step = $.evolve({ save });
      return state === saveStateOf($.model.save) ? step : step.emit(DocEditorEvents.SaveStateChanged({ state }));
    },
    // A new query (or a reopened picker) starts the picker's selection over.
    ChangedMenus: ($, { slash, link, mention }) =>
      $.evolve({
        slash,
        link,
        mention,
        picker: (picker) =>
          mention.query === $.model.mention.query && mention.open === $.model.mention.open
            ? picker
            : { ...picker, selectedIndex: 0 },
      }),
    ClickedSave: ($) => {
      const command = sessionCommand($.model, "save");
      return command === null ? $.model : $.run(command);
    },
    PressedSaveShortcut: ($) => {
      const command = sessionCommand($.model, "save");
      return command === null ? $.model : $.run(command);
    },
    ClickedUseDraft: ($) => {
      const command = sessionCommand($.model, "use-draft");
      return command === null ? $.model : $.run(command);
    },
    ClickedDiscardDraft: ($) => {
      const command = sessionCommand($.model, "discard-draft");
      return command === null ? $.model : $.run(command);
    },
    BlurredWindow: ($) => {
      const command = sessionCommand($.model, "flush-on-focus-loss");
      return command === null ? $.model : $.run(command);
    },
    HidPage: ($) => {
      const command = sessionCommand($.model, "flush-on-focus-loss");
      return command === null ? $.model : $.run(command);
    },
    ClickedReloadDoc: ($) =>
      $.model.session === null ? $.model : $.run(KeepDraftForReload.make({ session: $.model.session })),
    CompletedKeepDraftForReload: ($) => $.emit(DocEditorEvents.RequestedReload()),
    StartedReferenceLoad: ($, source) =>
      $.evolve({ picker: (picker) => ({ ...picker, load: { ...source, status: "loading" as const } }) }),
    LoadedReferenceEntries: ($, loaded) =>
      $.evolve({ picker: () => ({ loaded, load: null, selectedIndex: 0 }) }),
    FailedReferenceLoad: ($, source) =>
      $.evolve({ picker: (picker) => ({ ...picker, load: { ...source, status: "error" as const } }) }),
    PressedPickerKey: ($, { key }) => {
      const { entries } = pickerView($.model.picker, $.props.client, $.props.projectId);
      const { rowCount } = referencePickerRows(entries, $.model.mention.query);
      if (rowCount === 0) return $.model;
      const index = $.model.picker.selectedIndex;
      if (key === "ArrowDown") {
        return $.evolve({ picker: (picker) => ({ ...picker, selectedIndex: Math.min(index + 1, rowCount - 1) }) });
      }
      if (key === "ArrowUp") {
        return $.evolve({ picker: (picker) => ({ ...picker, selectedIndex: Math.max(index - 1, 0) }) });
      }
      const insert = pickCommand($.model, $.props, Math.min(index, rowCount - 1));
      return insert === null ? $.model : $.run(insert);
    },
    PickedReference: ($, { index }) => {
      const insert = pickCommand($.model, $.props, index);
      return insert === null ? $.model : $.run(insert);
    },
  },
  subscriptions: ({ model, props }) => {
    const { client, projectId } = props;
    const picker = pickerView(model.picker, client, projectId);
    const pickerOpen = model.mention.open && projectId !== null;
    const rows = referencePickerRows(picker.entries, model.mention.query);
    return [
      // Cmd/Ctrl+S saves instead of triggering the browser's Save dialog.
      HtmlSubscription.onDocument(
        "keydown",
        ({ key, meta, ctrl }) => (meta || ctrl) && key.toLowerCase() === "s" ? DocEditorMessage.PressedSaveShortcut() : undefined,
        { preventDefault: true },
      ),
      // Auto-save flush on focus loss: window blur and tab-hide.
      props.autoSave && HtmlSubscription.onWindow("blur", () => DocEditorMessage.BlurredWindow()),
      props.autoSave && HtmlSubscription.onVisibility((visible) => visible ? undefined : DocEditorMessage.HidPage()),
      // The picker's keys, in the capture phase: before ProseMirror sees them.
      // Its keymap swallows the same keys, so Enter never splits the block.
      pickerOpen && rows.rowCount > 0 && HtmlSubscription.onDocument(
        "keydown",
        ({ key }) => PICKER_KEYS.has(key) ? DocEditorMessage.PressedPickerKey({ key }) : undefined,
        { capture: true, preventDefault: true },
      ),
      // Lazy: nothing loads until the picker opens.
      pickerOpen && client !== null && loadReferenceEntries(client, projectId, picker.loaded?.at ?? null),
    ];
  },
  view: (h, model) => {
    const props = h.props;
    const { session, save } = model;
    const attached = session !== null;
    const picker = pickerView(model.picker, props.client, props.projectId);
    return Fragment(h, {
      slots: {
        children: [
          // autoSave hosts render their own indicator from SaveStateChanged — no manual Save row.
          attached && !props.autoSave ? SaveRow(h, save, DocEditorMessage.ClickedSave()) : null,
          save.lockConflict
            ? h.div.key("lock-conflict").attr("data-doc-editor-lock-conflict", "true").class(BANNER).children(
              `Another session is editing this document (lock expires at ${
                new Date(save.lockConflict.expiresAt).toLocaleTimeString()
              }). Saving is disabled until it is released.`,
            )
            : null,
          save.saveError
            ? h.div.key("save-error").class(BANNER).children(
              save.saveError.stale
                ? h.div.class("flex flex-wrap items-center gap-2").children(
                  h.span.children("Doc changed elsewhere — reload to continue. Your edits are kept."),
                  props.canReload
                    ? h.button
                      .attr("type", "button")
                      .class("rounded-[var(--radius)] border border-destructive/40 px-1.5 py-0.5 font-medium hover:bg-destructive/10")
                      .on("click", DocEditorMessage.ClickedReloadDoc())
                      .children("Reload doc")
                    : null,
                )
                : save.saveError.message,
            )
            : null,
          save.keptDraft && !save.saveError
            ? h.div
              .key("kept-draft")
              .attr("data-doc-editor-kept-draft", "true")
              .class("mb-2 flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-status-warning-border bg-status-warning-fill p-2 text-[length:var(--ds-font-size-ui-xs)]")
              .children(
                h.span.children("This is the newest version of the page. Your draft is kept and not saved."),
                h.button.attrs({ type: "button", disabled: props.locked === true ? true : undefined }).class(DRAFT_BUTTON).on("click", DocEditorMessage.ClickedUseDraft()).children("Use my draft"),
                h.button.attr("type", "button").class(DRAFT_BUTTON).on("click", DocEditorMessage.ClickedDiscardDraft()).children("Discard draft"),
              )
            : null,
          // tiptap's EditorContent element: ProseMirror's own element goes inside.
          h.div.key("editor").onMount(AttachDocEditor({
            document: props.document,
            projectId: props.projectId,
            documentPath: props.documentPath,
            autoSave: props.autoSave,
            autoSaveDelayMs: props.autoSaveDelayMs,
            changedBlockIds: props.changedBlockIds,
            context: props.context,
            client: props.client,
            host: props.host,
            ...(props.locked === undefined ? {} : { locked: props.locked }),
          })),
          attached && model.slash.open
            ? SlashMenuPopover(h, { key: "slash-menu", props: { session, menu: model.slash } })
            : null,
          attached && model.link.open
            ? LinkEditorPopover(h, { key: "link-editor", props: { session, link: model.link } })
            : null,
          attached && props.projectId !== null && model.mention.open
            ? ReferencePicker(h, {
              session,
              mention: model.mention,
              entries: picker.entries,
              status: picker.status,
              selectedIndex: model.picker.selectedIndex,
              onPick: (index) => DocEditorMessage.PickedReference({ index }),
            }).key("reference-picker")
            : null,
        ],
      },
    });
  },
});

/** The editor with its Commands and the registry its Mount, Commands and menus share. */
export const DocEditorContent = DocEditorContentNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(RunEditorSession.layer, KeepDraftForReload.layer, InsertReference.layer).pipe(
      Layer.provideMerge(DocEditorRegistry.layer),
    ),
  ),
);

const DocEditorDef = Html.component({
  name: "DocEditor",
  props: DocEditorProps,
  model: Schema.Null,
  message: DocEditorEvents,
  events: DocEditorEvents,
});

/**
 * The block editor: `<div data-doc-editor-root class="relative">` with the
 * editor inside. An Effect UI host declares it as a child:
 * `DocEditor(h, { props, onEmit })`.
 */
export const DocEditor = DocEditorDef.make({
  init: () => null,
  update: {
    SaveStateChanged: ($, event) => $.emit(DocEditorEvents.SaveStateChanged(event)),
    RequestedReload: ($) => $.emit(DocEditorEvents.RequestedReload()),
  },
  view: (h) =>
    h.div.attrs({ id: docPlaceId(h.props.document.id), "data-doc-editor-root": "true" }).class("relative").children(
      DocEditorContent(h, {
        props: h.props,
        onEmit: {
          SaveStateChanged: (event) => DocEditorEvents.SaveStateChanged(event),
          RequestedReload: () => DocEditorEvents.RequestedReload(),
        },
      }),
    ),
});

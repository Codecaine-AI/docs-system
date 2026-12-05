import { titleHeadingFixOps } from "@codecaine-ai/docs-model/lint";
import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { applyOps, type DocOp } from "@codecaine-ai/docs-model/doc-ops";
import { Editor, Extension } from "@tiptap/core";
import StarterKit from "@tiptap/starter-kit";
import { Context, Equal, Layer } from "effect";
import type { DocsClient, DraftLockInfo } from "../client";
import { DocCodeBlockHighlight } from "../components/code/editor-highlight";
import { DocCode, DocInlineCodeKinds, DocItalic, DocStrike } from "../components/rich-text/editor-marks";
import { INLINE_CODE_CLASSES, LINK_CLASSES } from "../render/block-classes";
import type { DocBlockSaveResult } from "../render/doc-block-view";
import { diffToOps, docToPM, pmToDoc, type PMNode } from "./core/convert";
import { DocEditLock, HOST_WRITE, cancelComposition, forgetComposition, isLocked } from "./core/edit-lock";
import { TEXT_BLOCK_NODES } from "./core/schema";
import { ChangedFlash, setChangedFlashIds } from "./decorations/changed-flash";
import { DocPlaceholder } from "./decorations/placeholder";
import type { RegisteredEditor } from "./editor-registry";
import { DocBlockPaste } from "./input/block-paste";
import { DocAtomTyping } from "./input/atom-typing";
import { buildDocInputRules } from "./input/input-rules";
import { DocKeymap } from "./input/keymap";
import { VideoDropHandler, cancelVideoDrops, type UploadVideoAsset } from "./input/video-embed";
import {
  CLOSED_LINK_EDITOR,
  LinkEditor,
  linkEditorData,
  linkEditorPluginKey,
  sameLinkEditor,
  type LinkEditorData,
} from "./menus/link-editor";
import {
  CLOSED_REFERENCE_MENTION,
  DocReference,
  ReferenceMention,
  referenceMentionData,
  referenceMentionPluginKey,
  sameReferenceMention,
  type ReferenceMentionData,
} from "./menus/reference-node";
import {
  CLOSED_SLASH_MENU,
  SlashMenu,
  sameSlashMenu,
  slashMenuData,
  slashMenuPluginKey,
  type SlashMenuData,
} from "./menus/SlashMenu";
import { DocDragHandle } from "./views/drag-handle";
import { DocDragSelect } from "./views/drag-select";
import { EffectUiRuntime, setNodeViewContext } from "./views/effect-ui-node-view";
import type { DocEditorNodeViewContextValue } from "./views/node-view-context";
import { ATOM_BLOCK_NODES_WITH_VIEWS, DocCodeBlockWithView } from "./views/node-views";

// The editing session of one DocEditor Mount: the tiptap Editor and its save
// loop. The AttachDocEditor Mount (DocEditor.ts) creates it with the editor's
// host element and destroys it when its Scope closes. Keystrokes reach
// ProseMirror and this class directly, with no Effect between: a transaction
// only reports to DocEditor's Model when what the Model draws changed (the
// save state on a dirty transition, a menu that opened or moved).
//
// Save path: `pmToDoc(editor.getJSON(), baseDoc, idFactory)` reconstructs the
// edited DocDocument, `diffToOps` against the doc this editor session STARTED
// from produces a small correct op batch, and `applyOps` of the host dispatches
// it through the backend route (`/docs/doc/ops`, hash precondition handled by
// the host). On success, `baseDoc` advances to the freshly-saved doc so the
// next save's diff is against the new baseline. On a stale (409) failure, the
// host is asked to reload the bundle but THIS editor's in-progress content is
// left untouched ("keep the draft, offer reload").
//
// Auto-save (opt-in via `autoSave`, Notion-style hosts): the manual Save row
// disappears and every edit schedules a debounced save (`autoSaveDelayMs`
// idle, bounded by a max-wait so a continuous typist still persists).
// Cmd/Ctrl+S stays as a manual flush, and the draft also flushes on window
// blur, tab-hide, and unmount. A stale (409) result or a lock conflict
// PAUSES the debounce — saving must not retry-loop into a known conflict —
// and resumes when the host reloads the doc (reseed clears the error) or the
// lock heartbeat re-acquires.
//
// The edit lock (`setEditable(false)`, core/edit-lock.ts): the doc stays on the
// page, but nothing the user does changes it or starts a save. With auto-save,
// the lock first saves the edits made before it. A reload of the server's doc
// still reaches a locked editor, as a host write.

export type DocEditorSaveState = "saved" | "dirty" | "saving" | "error";

/** The host's side of the editor: the save route and the optional seams. */
export type DocEditorHost = {
  /** Saves an op batch through the host's backend route. */
  readonly applyOps: (ops: DocOp[]) => Promise<DocBlockSaveResult>;
  /**
   * Uploads a video file dropped onto the editor and resolves to the
   * bundle-relative `src` a `video` block's props carry. Omit it and
   * video-file drops fall through to the browser default.
   */
  readonly uploadAsset?: UploadVideoAsset | undefined;
  /** Receives the tiptap `Editor` once it exists: a test seam, and imperative focus for hosts. */
  readonly onEditorReady?: ((editor: Editor) => void) | undefined;
  /**
   * Filled with a function that saves pending edits now: it waits for a save
   * already in flight, then saves what is still dirty (paused saves stay
   * paused) and resolves when that save settles. Cleared when the session ends.
   */
  readonly flushRef?: { current: (() => Promise<void>) | null } | undefined;
  /** Whether a new session's doc takes edits (default true). Each session reads it once, as it starts. */
  readonly isEditable?: (() => boolean) | undefined;
  /**
   * Filled with the session's `setEditable`: false locks the doc and true
   * unlocks it. Cleared when the session ends.
   */
  readonly setEditableRef?: { current: ((editable: boolean) => void) | null } | undefined;
};

/** What the session follows: DocEditor's props, as its Mount args give them. */
export interface DocEditorSessionInput {
  readonly document: DocDocument;
  readonly projectId: string | null;
  readonly documentPath: string | null;
  readonly autoSave: boolean;
  readonly autoSaveDelayMs: number | null;
  readonly changedBlockIds: ReadonlySet<string> | null;
  readonly context: DocEditorNodeViewContextValue;
  readonly client: DocsClient | null;
  readonly host: DocEditorHost;
}

export interface SaveError {
  readonly stale: boolean;
  readonly message: string;
}

/** What the editor's chrome draws: the save state, and whether a draft is set aside. */
export interface SaveSnapshot {
  readonly dirty: boolean;
  readonly saving: boolean;
  readonly saveError: SaveError | null;
  readonly lockConflict: DraftLockInfo | null;
  readonly keptDraft: boolean;
  /** False while the host has the doc locked: Save and "Use my draft" do nothing then. */
  readonly editable: boolean;
}

export interface MenuSnapshot {
  readonly slash: SlashMenuData;
  readonly link: LinkEditorData;
  readonly mention: ReferenceMentionData;
}

/** What the session tells DocEditor's Model, only when it changed. */
export type DocEditorSessionReport =
  | { readonly _tag: "SaveState"; readonly save: SaveSnapshot }
  | { readonly _tag: "Menus"; readonly menus: MenuSnapshot };

/** The save state a host's indicator shows. */
export const saveStateOf = (save: SaveSnapshot): DocEditorSaveState =>
  save.saving ? "saving" : save.saveError || save.lockConflict ? "error" : save.dirty ? "dirty" : "saved";

/**
 * The Layer the node views' runtime gets (EffectUiRuntime). Empty by default;
 * a browser check provides `Metric.FiberRuntimeMetrics` through it to count
 * the node views' fibers.
 */
export const NodeViewLayer = Context.Reference<Layer.Layer<never>>("DocEditor/NodeViewLayer", {
  defaultValue: () => Layer.empty,
});

// D22: draft locks are dumb TTL (2-5 min), heartbeat-refreshed. Renewing
// every 75s is comfortably inside that TTL even if one heartbeat is dropped.
const HEARTBEAT_INTERVAL_MS = 75_000;

// Auto-save debounce: ~1s idle feels Notion-like without saving per
// keystroke; the max-wait bound guarantees a continuous typist still
// persists every few seconds.
const AUTO_SAVE_DELAY_MS = 1_000;
const AUTO_SAVE_MAX_WAIT_MS = 5_000;

let idCounter = 0;

/**
 * Props compare by `Equal.equals`, which is structural for plain data, but the
 * editor tells a document by its identity: a new document object with equal
 * content is a host reload (or a refresh echo), and it advances the baseline
 * and clears a stale error. Marking each document and flash set the session
 * holds makes the next props comparison against it go by reference, so such a
 * document still reaches the session. The mark changes nothing in the object.
 */
const holdByReference = (input: DocEditorSessionInput): void => {
  Equal.byReferenceUnsafe(input.document);
  if (input.changedBlockIds) Equal.byReferenceUnsafe(input.changedBlockIds);
};

/** Mints a fresh block id — matches doc-ops.ts's `isId` charset (`[A-Za-z0-9][A-Za-z0-9_.:-]{0,96}`). */
function makeBlockId(): string {
  idCounter += 1;
  const random = Math.random().toString(36).slice(2, 8);
  return `pm-${Date.now().toString(36)}-${idCounter}-${random}`;
}

const DocInputRules = Extension.create({
  name: "docInputRules",
  addInputRules() {
    return buildDocInputRules(this.editor);
  },
});

const docContent = (document: DocDocument) => docToPM(document) as unknown as Record<string, unknown>;

/** The editor's extensions. `getUploadAsset` reads the host's latest uploader at drop time. */
const docEditorExtensions = (
  context: DocEditorNodeViewContextValue,
  nodeViewLayer: Layer.Layer<never>,
  getUploadAsset: () => UploadVideoAsset | undefined,
) => [
  // StarterKit supplies the top-level `doc`/`text` nodes (its
  // `Document`/`Text`) plus the bold/italic/strike/code marks + link +
  // undo/redo — every NODE type it would otherwise register (paragraph,
  // heading, lists, blockquote, codeBlock, horizontalRule) is disabled
  // since schema.ts's Doc* nodes replace them one-for-one (matching the
  // input-rules.test.ts harness convention). `trailingNode` is ALSO
  // disabled: its whole purpose is auto-inserting an empty trailing
  // paragraph so users can always click below the last block, but here
  // that would silently insert a real, persisted empty `docParagraph`
  // DocBlock into every saved doc (diffToOps has no way to distinguish
  // "the user's content" from "TipTap's UX filler") — violates the
  // save-boundary contract (a no-op edit must diff to zero ops).
  StarterKit.configure({
    blockquote: false,
    bulletList: false,
    // Inline `code` is re-registered below as DocCode (it must not
    // exclude bold/italic/strike/link — see editor-marks.ts).
    code: false,
    codeBlock: false,
    // The drop-line drawn while dragging blocks (grip reorder). The
    // class hands its look to the host stylesheet — docs-workbench
    // styles color/thickness/opacity via the style rail's
    // --docs-dropcursor-* vars.
    dropcursor: { class: "docs-drop-cursor", width: 3 },
    heading: false,
    horizontalRule: false,
    // Italic/strike are re-registered below WITHOUT their markdown
    // typing shortcuts (see DocItalic/DocStrike in rich-text
    // editor-nodes) — bold + inline code are the only auto-converting
    // marks.
    italic: false,
    strike: false,
    // linkOnPaste is ALSO off: link-editor.ts's paste plugin owns
    // paste-URL-over-selection (Notion semantics), and a URL pasted at a
    // collapsed cursor must insert as plain text — TipTap's default
    // linkOnPaste would mark it.
    // External links wear the read surface's link look (solid hairline
    // underline, link color) — render/block-classes.ts LINK_CLASSES.
    link: {
      openOnClick: false,
      autolink: false,
      linkOnPaste: false,
      HTMLAttributes: { class: LINK_CLASSES },
    },
    listItem: false,
    listKeymap: false,
    orderedList: false,
    paragraph: false,
    trailingNode: false,
  }),
  // The one runtime every Effect UI node view of this editor forks into,
  // with the host's canvas/sequence/asset/app-embed context.
  EffectUiRuntime.configure({ layer: nodeViewLayer, context }),
  // Italic/strike marks minus their markdown typing shortcuts (see the
  // StarterKit config above).
  DocItalic,
  DocStrike,
  // Inline `code` MARK spans get the same Notion-style chip as the
  // read surface (DeltaSpans) so a mark applied while typing
  // looks identical in and out of edit mode.
  DocCode.configure({ HTMLAttributes: { class: INLINE_CODE_CLASSES } }),
  // Typed inline code: colors each code chip by what it holds, as the
  // read surface does (rich-text editor-marks.ts).
  DocInlineCodeKinds,
  // The code block swaps in its node view (language picker); its
  // live-highlight decorations ride the extension right after.
  ...TEXT_BLOCK_NODES.filter((node) => node.name !== "docCodeBlock"),
  DocCodeBlockWithView,
  DocCodeBlockHighlight,
  ...ATOM_BLOCK_NODES_WITH_VIEWS,
  DocReference,
  SlashMenu,
  ReferenceMention,
  // Mod-K link popover + paste-URL-over-selection (authoring UI for the
  // link mark StarterKit already registers — autolink/openOnClick stay
  // off above; see link-editor.ts).
  LinkEditor,
  // Paste/drop-a-video authoring: URL drops + file-drop upload (the
  // provider-URL PASTE path runs inside LinkEditor's handlePaste — see
  // input/video-embed.ts).
  VideoDropHandler.configure({ getUploadAsset }),
  // While the host has editing off, every doc change but a host write is refused (core/edit-lock.ts).
  DocEditLock,
  // Block-shaped pastes (a copied run of blocks, in-app or cross-page)
  // insert at the TOP LEVEL as whole blocks — PM's default fit would
  // nest them into the caret block's `block*` slot and merge the first
  // block's text (R2-D16; see input/block-paste.ts).
  DocBlockPaste,
  DocAtomTyping,
  DocInputRules,
  ChangedFlash,
  // Notion-style Enter/Backspace behavior (sibling paragraph after a
  // heading, exit-list on empty item, ...) — see keymap.ts for why the
  // PM default splitBlock is wrong for the "docBlockText block*" shape.
  DocKeymap,
  // Gray placeholder hints on empty blocks (injects its own scoped CSS).
  DocPlaceholder,
  // Left-side ⠿ grip for reordering top-level blocks (drag rides PM's
  // native node-drag + the StarterKit dropCursor above).
  DocDragHandle,
  // Notion-style rubber-band multi-block selection (background drag);
  // selected runs move together through the grip.
  DocDragSelect,
];

/** The editor root's attributes: main's, with no role (see the constructor). */
const EDITOR_ATTRIBUTES = {
  class: "docs-editor-prosemirror focus:outline-none",
  "data-doc-editor": "true",
};

/**
 * One editing session: a tiptap Editor in `element`, the save loop, the
 * draft lock, and the reports to DocEditor's Model. `destroy` flushes what
 * auto-save still owes, releases the lock and destroys the editor.
 */
export class DocEditorSession implements RegisteredEditor {
  /** The session id: the registry key, and the draft-lock session id of this mount. */
  readonly id: string = crypto.randomUUID();
  readonly editor: Editor;

  private input: DocEditorSessionInput;
  private readonly report: (report: DocEditorSessionReport) => void;
  private readonly view: Window | null;

  // The doc this editing session's diff is computed against. Advances to the
  // freshly-saved doc after a successful save; left untouched on failure
  // (including 409-stale) so the in-progress edit + next retry diff correctly.
  private baseDoc: DocDocument;
  // The last document the editor was seeded with, or our own save reflected
  // back: a new identity reseeds, this one does not.
  private lastSeededDoc: DocDocument;

  private dirty = false;
  private saving = false;
  private saveError: SaveError | null = null;
  private lockConflict: DraftLockInfo | null = null;
  // The draft a stale-banner reload set aside: the editor shows the fresh page,
  // and this keeps the draft until the user restores or discards it.
  private keptDraft: Record<string, unknown> | null = null;
  private saved: SaveSnapshot;

  // CP9 (TG9.3) draft locks — D22: best-effort dumb TTL locks, not a
  // correctness mechanism (the backend's hash-precondition check on save is
  // the real backstop). The lock methods are OPTIONAL on the client — a
  // read-only client omits them and the lock steps stay inert.
  private hasAcquired = false;
  // Bumped whenever an acquire's answer stops mattering (clean again, or a
  // new project, path or client), so a late answer is dropped.
  private acquireToken = 0;
  // The latest acquire request, so a release issued right after it (an edit
  // undone before its save) cannot reach the server first and leave the lock
  // held.
  private acquireInFlight: Promise<unknown> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private heartbeatKey: string | null = null;
  private heartbeatClient: DocsClient | null = null;

  // Settles when the save in flight (if any) finishes; flush waits on it.
  private inFlightSave: Promise<void> | null = null;
  // Monotonic edit counter. A save captures it before diffing; if it moved
  // by completion, keystrokes landed DURING the in-flight save, so the doc
  // must stay dirty and reschedule instead of being marked clean (the saved
  // snapshot predates those edits).
  private updateSeq = 0;
  // Latest PM state doc, captured on update: the destroy flush diffs from it.
  private pmDoc: Editor["state"]["doc"] | null = null;
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  // Wall-clock start of the current pending-edit window, for the max-wait
  // bound. Null whenever nothing is pending.
  private firstPendingEditAt: number | null = null;

  private menus: MenuSnapshot = { slash: CLOSED_SLASH_MENU, link: CLOSED_LINK_EDITOR, mention: CLOSED_REFERENCE_MENTION };
  private destroyed = false;

  constructor(
    element: HTMLElement,
    input: DocEditorSessionInput,
    nodeViewLayer: Layer.Layer<never>,
    report: (report: DocEditorSessionReport) => void,
  ) {
    holdByReference(input);
    this.input = input;
    this.report = report;
    this.view = element.ownerDocument.defaultView;
    this.baseDoc = input.document;
    this.lastSeededDoc = input.document;
    const startsEditable = input.host.isEditable?.() ?? true;
    // tiptap makes its view before the view has plugins, and tiptap's own `editable` is a plugin
    // prop: a doc that starts locked would be `contenteditable="true"` until the plugins arrive.
    // As a direct prop it holds from the view's first DOM, so such a doc is never editable.
    let made: Editor | undefined;
    const editorProps = {
      attributes: EDITOR_ATTRIBUTES,
      editable: () => made?.options.editable ?? startsEditable,
    };
    this.editor = made = new Editor({
      element,
      extensions: docEditorExtensions(input.context, nodeViewLayer, () => this.input.host.uploadAsset),
      content: docContent(input.document),
      editable: startsEditable,
      editorProps,
      // tiptap's setEditable emits an update with no doc change: it is not an edit.
      onUpdate: ({ editor, transaction, appendedTransactions }) => {
        if (transaction.docChanged || appendedTransactions.some((tr) => tr.docChanged)) this.onUpdate(editor);
      },
      onTransaction: ({ editor }) => this.onTransaction(editor),
    });
    // Main's editor (@tiptap/react) called setOptions after it mounted, which set the
    // view's attributes to exactly these and so dropped tiptap's default role="textbox".
    // Do the same, so the editor root's DOM and accessibility tree match main's.
    this.editor.setOptions({ editorProps });
    this.saved = this.snapshot();
    this.view?.addEventListener("beforeunload", this.onBeforeUnload);
    if (input.changedBlockIds) setChangedFlashIds(this.editor, input.changedBlockIds);
    if (input.host.flushRef) input.host.flushRef.current = this.flush;
    if (input.host.setEditableRef) input.host.setEditableRef.current = this.setEditable;
    input.host.onEditorReady?.(this.editor);
  }

  // ---- following the props ------------------------------------------------

  /** Follows DocEditor's new props: the document, the lock target, the host and the flash set. */
  update(next: DocEditorSessionInput): void {
    if (this.destroyed) return;
    const prev = this.input;
    holdByReference(next);
    this.input = next;
    if (next.context !== prev.context) setNodeViewContext(this.editor, next.context);
    if (next.changedBlockIds !== prev.changedBlockIds && next.changedBlockIds) {
      setChangedFlashIds(this.editor, next.changedBlockIds);
    }
    if (next.host.flushRef !== prev.host.flushRef) {
      if (prev.host.flushRef?.current === this.flush) prev.host.flushRef.current = null;
      if (next.host.flushRef) next.host.flushRef.current = this.flush;
    }
    if (next.host.setEditableRef !== prev.host.setEditableRef) {
      if (prev.host.setEditableRef?.current === this.setEditable) prev.host.setEditableRef.current = null;
      if (next.host.setEditableRef) next.host.setEditableRef.current = this.setEditable;
    }
    if (next.host.onEditorReady !== prev.host.onEditorReady) next.host.onEditorReady?.(this.editor);
    if (next.document !== prev.document) this.reseed(next.document);
    if (next.projectId !== prev.projectId || next.documentPath !== prev.documentPath || next.client !== prev.client) {
      this.acquireToken++;
      this.syncLock();
    }
    if (next.autoSave !== prev.autoSave || next.autoSaveDelayMs !== prev.autoSaveDelayMs) this.resumeAutoSave();
  }

  // Re-seed the editor content whenever a NEW document identity/root arrives
  // from outside (e.g. after a reload following a stale save, or switching
  // to a different doc) — never on our own successful-save reconciliation,
  // which updates baseDoc directly instead of round-tripping through this.
  private reseed(document: DocDocument): void {
    if (document === this.lastSeededDoc) return;
    this.lastSeededDoc = document;
    // Identity changed but content didn't: typically the SSE echo of our own
    // save round-tripping back through the host's refetch (auto-save ->
    // file change -> events -> fetchBundle -> new object). setContent here
    // would destroy the caret/selection ~1s after every typing pause, so
    // only the diff baseline advances and in-progress edits (if any) stay.
    // A host reload after a 409 lands here too when the reloaded doc matches
    // our baseline — clearing the error below still unpauses auto-save.
    if (serializeDocDocument(document) === serializeDocDocument(this.baseDoc)) {
      this.baseDoc = document;
      this.saveError = null;
      // A reload that found the page unchanged leaves the draft in the editor. Any other
      // same-content refresh (an event echo) keeps a draft that was set aside.
      if (this.dirty) this.keptDraft = null;
      this.changed();
      return;
    }
    this.baseDoc = document;
    this.cancelPendingAutoSave();
    this.firstPendingEditAt = null;
    this.setContentAsHost(document);
    this.pmDoc = this.editor.state.doc;
    this.setDirty(false);
    // Clearing the error also UNPAUSES auto-save after a 409: the host's
    // reload delivered a fresh doc, so the next edit may schedule again.
    this.saveError = null;
    this.changed();
  }

  /**
   * Replaces the editor's content with the server's doc: a host write, which a
   * locked editor takes too. It is not an edit, so it reports no update.
   */
  private setContentAsHost(document: DocDocument): void {
    forgetComposition(this.editor);
    this.editor.chain().setMeta(HOST_WRITE, true).setContent(docContent(document), { emitUpdate: false }).run();
  }

  // ---- the edit lock -------------------------------------------------------

  private locked(): boolean {
    return !this.destroyed && isLocked(this.editor);
  }

  /**
   * Turns editing on or off, for the host (`setEditableRef`). Off is the edit
   * lock: the doc stays on the page with its ids, and from this call on
   * nothing the user does changes it or starts a save.
   *
   * What the user had in progress ends with the lock. An IME composition is
   * cancelled and its provisional text leaves the doc. An open slash, link or
   * reference menu closes, and a video drop still uploading inserts nothing.
   * With auto-save, the edits made before the lock are saved now, so the
   * server has them and a later reload can reach the doc.
   */
  readonly setEditable = (editable: boolean): void => {
    if (this.destroyed || this.editor.isEditable === editable) return;
    if (!editable) {
      cancelComposition(this.editor);
      if (this.pmDoc) this.pmDoc = this.editor.state.doc;
    }
    const { state, view } = this.editor;
    view.dispatch(
      cancelVideoDrops(state.tr)
        .setMeta(slashMenuPluginKey, { forceClose: true })
        .setMeta(linkEditorPluginKey, { forceClose: true })
        .setMeta(referenceMentionPluginKey, { forceClose: true }),
    );
    if (!editable && this.input.autoSave) void this.savePending(true);
    // tiptap emits an update with no doc change: the node views follow it, and it is not an edit.
    this.editor.setEditable(editable);
    this.changed();
    if (editable) this.resumeAutoSave();
  };

  // ---- reporting -----------------------------------------------------------

  private snapshot(): SaveSnapshot {
    return {
      dirty: this.dirty,
      saving: this.saving,
      saveError: this.saveError,
      lockConflict: this.lockConflict,
      keptDraft: this.keptDraft !== null,
      editable: this.destroyed || !isLocked(this.editor),
    };
  }

  /** Reports the save state when it differs from the last report. */
  private changed(): void {
    if (this.destroyed) return;
    const next = this.snapshot();
    const prev = this.saved;
    if (
      next.dirty === prev.dirty && next.saving === prev.saving && next.saveError === prev.saveError &&
      next.lockConflict === prev.lockConflict && next.keptDraft === prev.keptDraft && next.editable === prev.editable
    ) return;
    this.saved = next;
    this.report({ _tag: "SaveState", save: next });
  }

  private onTransaction(editor: Editor): void {
    // A locked doc draws no menu, whatever a selection change opens in the plugins.
    const locked = isLocked(editor);
    const slash = locked ? CLOSED_SLASH_MENU : slashMenuData(editor.state);
    const link = locked ? CLOSED_LINK_EDITOR : linkEditorData(editor.state);
    const mention = locked ? CLOSED_REFERENCE_MENTION : referenceMentionData(editor.state);
    const prev = this.menus;
    if (sameSlashMenu(slash, prev.slash) && sameLinkEditor(link, prev.link) && sameReferenceMention(mention, prev.mention)) {
      return;
    }
    this.menus = { slash, link, mention };
    if (!this.destroyed) this.report({ _tag: "Menus", menus: this.menus });
  }

  private onUpdate(editor: Editor): void {
    this.updateSeq += 1;
    this.pmDoc = editor.state.doc;
    this.setDirty(true);
    this.changed();
    this.scheduleAutoSave();
  }

  private setDirty(dirty: boolean): void {
    if (this.dirty === dirty) return;
    this.dirty = dirty;
    this.syncLock();
  }

  private setLockConflict(lockConflict: DraftLockInfo | null): void {
    const cleared = this.lockConflict !== null && lockConflict === null;
    this.lockConflict = lockConflict;
    this.changed();
    // Auto-save resume after a lock conflict: the 75s heartbeat clears the
    // conflict once the other session releases (or its TTL lapses) — if
    // edits are still pending, arm the debounce they were denied.
    if (cleared) this.resumeAutoSave();
  }

  // ---- draft locks ---------------------------------------------------------

  private lockTarget(): { readonly projectId: string; readonly documentPath: string } | null {
    const { projectId, documentPath } = this.input;
    return projectId && documentPath ? { projectId, documentPath } : null;
  }

  // Acquire the draft lock on the first dirty transition (not on every edit
  // while dirty) — best-effort per D22: a network failure or thrown error
  // never blocks local editing, it's only logged. `hasAcquired` resets once
  // the doc goes clean again (save/discard) so a later edit re-acquires/
  // re-checks the lock. While dirty, heartbeat the lock on a fixed interval,
  // renewing it well inside the backend's TTL.
  private syncLock(): void {
    if (!this.dirty) {
      this.hasAcquired = false;
      this.acquireToken++;
    }
    this.syncHeartbeat();
    if (!this.dirty || this.hasAcquired) return;
    const target = this.lockTarget();
    const client = this.input.client;
    const acquire = client?.acquireDraftLock?.bind(client);
    if (target === null || !acquire) return;
    this.hasAcquired = true;
    const token = ++this.acquireToken;
    const request = acquire(target.projectId, target.documentPath, "doc", this.id);
    this.acquireInFlight = request;
    void request
      .then((result) => {
        if (token !== this.acquireToken || this.destroyed) return;
        this.setLockConflict(result.ok ? null : result.heldBy);
      })
      .catch((error: unknown) => {
        console.warn("acquireDraftLock failed (best-effort, ignoring):", error);
      });
  }

  private syncHeartbeat(): void {
    const target = this.lockTarget();
    const client = this.input.client;
    const heartbeat = client?.heartbeatDraftLock?.bind(client);
    const key = this.dirty && target !== null && heartbeat && !this.destroyed
      ? `${target.projectId}\u0000${target.documentPath}`
      : null;
    if (key === this.heartbeatKey && (key === null || this.heartbeatClient === client)) return;
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.heartbeatKey = key;
    this.heartbeatClient = client;
    if (key === null || target === null || !heartbeat) return;
    this.heartbeat = setInterval(() => {
      void heartbeat(target.projectId, target.documentPath, "doc", this.id)
        .then((result) => {
          // Clears a stale conflict too: if the other session released (or
          // its TTL lapsed), the heartbeat re-acquires and Save unblocks.
          if (!this.destroyed) this.setLockConflict(result.ok ? null : result.heldBy);
        })
        .catch((error: unknown) => {
          console.warn("heartbeatDraftLock failed (best-effort, ignoring):", error);
        });
    }, HEARTBEAT_INTERVAL_MS);
  }

  private release(): void {
    const target = this.lockTarget();
    const client = this.input.client;
    if (target === null) return;
    void client?.releaseDraftLock?.(target.projectId, target.documentPath, "doc", this.id).catch(() => {});
  }

  // ---- auto-save -----------------------------------------------------------

  private autoSaveDelay(): number {
    return this.input.autoSaveDelayMs ?? AUTO_SAVE_DELAY_MS;
  }

  private cancelPendingAutoSave(): void {
    if (this.autoSaveTimer !== null) {
      clearTimeout(this.autoSaveTimer);
      this.autoSaveTimer = null;
    }
  }

  private scheduleAutoSave(): void {
    if (!this.input.autoSave || this.destroyed || this.locked()) return;
    // In-flight save: its completion reschedules if the seq counter moved —
    // a timer armed now would just fire into the saving early-return.
    if (this.saving) return;
    // Paused: a known 409 (until reload reseeds) or a lock conflict (until
    // the heartbeat re-acquires) — auto-retrying would loop into the same
    // rejection.
    if (this.saveError?.stale || this.lockConflict) return;
    const delay = this.autoSaveDelay();
    // The max-wait bound scales with the delay (5×, floor 5s), so a test
    // passing a huge delay disables the max-wait flush too.
    const maxWait = Math.max(AUTO_SAVE_MAX_WAIT_MS, delay * 5);
    const now = Date.now();
    if (this.firstPendingEditAt === null) this.firstPendingEditAt = now;
    const remainingMaxWait = this.firstPendingEditAt + maxWait - now;
    this.cancelPendingAutoSave();
    this.autoSaveTimer = setTimeout(
      () => {
        this.autoSaveTimer = null;
        void this.save();
      },
      Math.max(0, Math.min(delay, remainingMaxWait)),
    );
  }

  private resumeAutoSave(): void {
    if (!this.input.autoSave || this.lockConflict) return;
    if (this.dirty) this.scheduleAutoSave();
  }

  // ---- saving --------------------------------------------------------------

  /**
   * Saves the pending edits now (the Save button, Cmd/Ctrl+S and the auto-save
   * debounce). A locked editor starts no save: what is unsaved waits for the unlock.
   */
  readonly save = (): Promise<void> => this.locked() ? Promise.resolve() : this.runSave();

  private async runSave(): Promise<void> {
    if (this.saving || this.destroyed) return;
    const editor = this.editor;
    // This save subsumes any pending debounce; edits arriving while it is in
    // flight start a fresh window (via the seq-counter reschedule below).
    this.cancelPendingAutoSave();
    this.firstPendingEditAt = null;
    const seqAtStart = this.updateSeq;
    const currentDoc = pmToDoc(editor.getJSON() as PMNode, this.baseDoc, makeBlockId);
    const ops = diffToOps(this.baseDoc, currentDoc, makeBlockId);
    const target = this.lockTarget();
    const client = this.input.client;
    if (ops.length === 0) {
      // Nothing to write (e.g. an edit undone before the debounce fired),
      // but the first dirty transition already acquired the draft lock —
      // release it and clear the conflict exactly as a successful save does,
      // or the lock sits held until its TTL lapses and blocks other sessions.
      this.setDirty(false);
      const release = client?.releaseDraftLock?.bind(client);
      if (target !== null && release) {
        void Promise.resolve(this.acquireInFlight)
          .catch(() => {})
          .then(() => release(target.projectId, target.documentPath, "doc", this.id))
          .catch(() => {});
      }
      this.lockConflict = null;
      this.changed();
      return;
    }
    this.saving = true;
    let settleInFlight: () => void = () => {};
    this.inFlightSave = new Promise<void>((resolve) => {
      settleInFlight = resolve;
    });
    this.saveError = null;
    this.changed();
    // Deferred past the `finally` so the fresh debounce window is armed
    // AFTER saving is false again (scheduleAutoSave skips while saving).
    let rescheduleAfter = false;
    try {
      const result = await this.input.host.applyOps(ops);
      if (result.ok) {
        if (result.doc) {
          // The host handed back the backend's post-save doc: it is both the
          // exact diff baseline for the next save AND — because hosts like
          // DocPage feed the SAME object back down as the `document` prop —
          // the identity token that lets the reseed above recognize our own
          // save reflected back and skip the cursor-resetting setContent.
          if (result.normalization?.ops.length && !editor.isDestroyed) {
            // Reconcile the latest editor content, including keystrokes entered
            // while saving, without replacing those keystrokes with the response.
            const liveDoc = pmToDoc(editor.getJSON() as PMNode, currentDoc, makeBlockId);
            const liveFixes = titleHeadingFixOps(liveDoc);
            const normalized = applyOps(liveDoc, liveFixes);
            if (normalized.ok && liveFixes.length) {
              const selection = editor.state.selection;
              this.setContentAsHost(normalized.doc);
              const limit = editor.state.doc.content.size;
              editor.commands.setTextSelection({ from: Math.min(selection.from, limit), to: Math.min(selection.to, limit) });
            }
          }
          this.baseDoc = result.doc;
          this.lastSeededDoc = result.doc;
        } else {
          // Advance the baseline to EXACTLY what the backend now has — i.e.
          // `ops` applied to the old baseline — not to `currentDoc`: diffToOps
          // may have re-identified doomed-survivor blocks (fresh ids for
          // block type changes / subtree-delete escapees, see convert.ts), in
          // which case currentDoc's ids no longer match the backend and every
          // subsequent diff would emit ops against ids the backend doesn't
          // have. When no re-identification happened, applyOps(base, ops)
          // equals currentDoc anyway; any residual PM-attr id divergence
          // (rare) heals through delete+insert churn on later saves instead of
          // failing them.
          const reconciled = applyOps(this.baseDoc, ops, makeBlockId);
          this.baseDoc = reconciled.ok ? reconciled.doc : currentDoc;
          this.lastSeededDoc = currentDoc;
        }
        if (this.updateSeq !== seqAtStart) {
          // Keystrokes landed during the in-flight save: the doc is still
          // dirty relative to the new baseline. Keep the lock, keep the
          // dirty flag, and (in autoSave mode) arm a fresh debounce window.
          rescheduleAfter = true;
        } else {
          this.setDirty(false);
          if (target !== null) {
            void client?.releaseDraftLock?.(target.projectId, target.documentPath, "doc", this.id).catch(() => {});
          }
          this.lockConflict = null;
        }
      } else {
        this.saveError = { stale: result.stale, message: result.message };
      }
    } catch (error) {
      this.saveError = {
        stale: false,
        message: error instanceof Error ? error.message : "Failed to save document.",
      };
    } finally {
      this.saving = false;
      this.inFlightSave = null;
      settleInFlight();
      this.changed();
    }
    if (rescheduleAfter) this.scheduleAutoSave();
  }

  private paused(): boolean {
    return !this.dirty || this.saveError?.stale === true || this.lockConflict !== null;
  }

  /**
   * Host-driven flush (`flushRef`): finish the save in flight, then save what
   * is still pending. A paused save (409 / lock conflict) is not retried, and
   * a locked editor starts no save.
   */
  readonly flush = (): Promise<void> => this.savePending(false);

  /**
   * Finishes the save in flight, then saves what is still pending and not
   * paused. `forLock` is the lock's own save of the edits made before it: the
   * only save a locked editor starts.
   */
  private async savePending(forLock: boolean): Promise<void> {
    if (this.inFlightSave) await this.inFlightSave;
    if (this.paused() || (!forLock && this.locked())) return;
    await this.runSave();
  }

  /**
   * Auto-save flush on focus loss: window blur and tab-hide are the moments a
   * debounce window would otherwise silently outlive the user's attention.
   * Paused like the debounce: a known conflict is never retried by a blur or
   * tab switch.
   */
  flushOnFocusLoss(): void {
    if (!this.input.autoSave || this.paused()) return;
    void this.save();
  }

  // ---- the set-aside draft -------------------------------------------------

  /** Sets the draft aside before a reload replaces it with the fresh page. */
  keepDraftForReload(): void {
    if (!this.dirty) return;
    this.keptDraft = this.editor.getJSON() as Record<string, unknown>;
    this.changed();
  }

  /**
   * A user action: the set-aside draft replaces the page, and saves with the
   * fresh hash. A locked editor keeps the draft set aside.
   */
  useKeptDraft(): void {
    const draft = this.keptDraft;
    if (draft === null || this.locked()) return;
    this.keptDraft = null;
    this.changed();
    this.editor.commands.setContent(draft);
  }

  discardKeptDraft(): void {
    if (this.keptDraft === null) return;
    this.keptDraft = null;
    this.changed();
  }

  // beforeunload guard — a plain confirm-style guard is still the only way
  // to warn the user before a hard navigation/tab-close discards in-progress
  // edits. A best-effort release keeps the lock from sitting held until its
  // TTL expires. No HtmlSubscription covers beforeunload, so the session
  // listens for the life of its Mount.
  private readonly onBeforeUnload = (event: BeforeUnloadEvent) => {
    // A draft set aside after a stale reload is unsaved work too.
    if (!this.dirty && this.keptDraft === null) return;
    if (this.dirty) this.release();
    event.preventDefault();
    event.returnValue = "";
  };

  // ---- the end -------------------------------------------------------------

  /**
   * Ends the session when its Mount's Scope closes: the auto-save flush
   * (fire-and-forget, skipped while paused: flushing into a known 409/423 can
   * only re-fail), the lock release when the doc was still dirty, then the
   * editor itself.
   */
  destroy(): void {
    if (this.destroyed) return;
    this.cancelPendingAutoSave();
    if (this.input.autoSave && !this.paused() && this.pmDoc) {
      try {
        const currentDoc = pmToDoc(this.pmDoc.toJSON() as PMNode, this.baseDoc, makeBlockId);
        const ops = diffToOps(this.baseDoc, currentDoc, makeBlockId);
        if (ops.length > 0) void this.input.host.applyOps(ops).catch(() => {});
      } catch {
        // Best-effort — a conversion failure must not break unmount.
      }
    }
    if (this.dirty) this.release();
    this.destroyed = true;
    this.acquireToken++;
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.view?.removeEventListener("beforeunload", this.onBeforeUnload);
    if (this.input.host.flushRef?.current === this.flush) this.input.host.flushRef.current = null;
    if (this.input.host.setEditableRef?.current === this.setEditable) this.input.host.setEditableRef.current = null;
    this.editor.destroy();
  }
}

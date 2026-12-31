import { docBlockOrder, serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { applyOps, type DocOp } from "@codecaine-ai/docs-model/doc-ops";
import { Editor, Extension } from "@tiptap/core";
import { Slice, type Node } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { Mapping, ReplaceAroundStep } from "@tiptap/pm/transform";
import StarterKit from "@tiptap/starter-kit";
import { Context, Equal, Layer } from "effect";
import type { DocsClient, DraftLockInfo } from "../client";
import { DocCodeBlockHighlight } from "../components/code/editor-highlight";
import { DocCode, DocInlineCodeKinds, DocItalic, DocStrike } from "../components/rich-text/editor-marks";
import { INLINE_CODE_CLASSES, LINK_CLASSES } from "../render/block-classes";
import type { DocBlockSaveResult } from "../render/doc-block-view";
import { diffToOps, docToPM, pmToDoc, type PMNode } from "./core/convert";
import { TEXT_BLOCK_NODES } from "./core/schema";
import { ChangedFlash, setChangedFlashIds } from "./decorations/changed-flash";
import { DocPlaceholder } from "./decorations/placeholder";
import type { RegisteredEditor } from "./editor-registry";
import { DocBlockPaste } from "./input/block-paste";
import { DocAtomTyping } from "./input/atom-typing";
import { buildDocInputRules } from "./input/input-rules";
import { DOC_LOCK_HOST_CHANGE, DocLock } from "./input/doc-lock";
import { DocKeymap } from "./input/keymap";
import { VideoDropHandler, type UploadVideoAsset } from "./input/video-embed";
import { CLOSED_LINK_EDITOR, LinkEditor, linkEditorData, sameLinkEditor, type LinkEditorData } from "./menus/link-editor";
import {
  CLOSED_REFERENCE_MENTION,
  DocReference,
  ReferenceMention,
  referenceMentionData,
  sameReferenceMention,
  type ReferenceMentionData,
} from "./menus/reference-node";
import { CLOSED_SLASH_MENU, SlashMenu, sameSlashMenu, slashMenuData, type SlashMenuData } from "./menus/SlashMenu";
import { DocDragHandle } from "./views/drag-handle";
import { DocDragSelect } from "./views/drag-select";
import { EffectUiRuntime, commitPendingText, setNodeViewContext } from "./views/effect-ui-node-view";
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
  /**
   * Locked: the editor is not editable and refuses every change to the doc (input/doc-lock.ts).
   * Links, embeds, selection and copy still work. A host reseed still applies. Default false.
   */
  readonly locked?: boolean | undefined;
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

/** Map only the server's corrections through edits made since the request. */
function reconcileHeadings(state: EditorState, sent: Node, edits: Mapping, saved: DocDocument, fixes: DocOp[]) {
  const tr = state.tr.setMeta(DOC_LOCK_HOST_CHANGE, true).setMeta("preventUpdate", true).setMeta("addToHistory", false);
  const cases = new Map<string, string>();
  let removedTitle: string | undefined;
  for (const fix of fixes) {
    if (fix.type === "deleteBlock" && fix.mode === "reparent") removedTitle = fix.blockId;
    if (fix.type === "updateBlock" && fix.text) {
      // A reference occupies one editor position regardless of its label length.
      cases.set(fix.blockId, fix.text.map(span => span.attributes?.reference ? "\uFFFC" : span.insert).join(""));
    }
  }

  // New headings may not yet have an id in the editor. Normalization preserves
  // heading order, except for the opening H1, whose children keep their places.
  const ids = docBlockOrder(saved).filter(id => id !== saved.root && saved.blocks[id]!.type === "heading");
  if (removedTitle) ids.unshift(removedTitle);
  let index = 0;
  sent.descendants((heading, pos) => {
    if (heading.type.name !== "docHeading") return;
    const id = ids[index++];
    const corrected = cases.get(id);
    if (!corrected) return;
    const start = edits.mapResult(pos);
    const live = tr.doc.nodeAt(start.pos);
    if (start.deleted || live?.type !== heading.type) return;
    const text = heading.child(0);
    const original = text.textBetween(0, text.content.size, "", "\uFFFC");
    if (corrected.length !== original.length) return;
    if (live.attrs.blockId !== id) tr.setNodeAttribute(start.pos, "blockId", id);
    const liveFrom = start.pos + 2; // heading and docBlockText opening tokens
    const liveTo = liveFrom + live.child(0).content.size;
    // Case fixes preserve length. Replacing only changed letters leaves the
    // selection and undo steps inside the heading mapped to their own text.
    for (let i = 0; i < original.length; i++) {
      if (original[i] === corrected[i]) continue;
      const at = edits.mapResult(pos + 2 + i);
      if (at.deleted || at.pos < liveFrom || at.pos >= liveTo) continue;
      const next = tr.doc.resolve(at.pos).nodeAfter;
      if (next?.text?.[0] !== original[i] || next.marks.some(mark => mark.type.name === "code")) continue;
      tr.replaceWith(at.pos, at.pos + 1, state.schema.text(corrected[i]!, next.marks));
    }
  });

  // Strip the repeated title last. Keep its children (and their history) in
  // the gap, and leave a title the user has since rewritten or moved alone.
  const title = tr.doc.firstChild;
  const opening = edits.mapResult(0);
  if (removedTitle && !opening.deleted && opening.pos === 0 && title?.type.name === "docHeading" &&
      title.attrs.level === 1 && title.firstChild?.eq(sent.firstChild!.child(0))) {
    if (title.childCount === 1) tr.delete(0, title.nodeSize);
    else tr.step(new ReplaceAroundStep(0, title.nodeSize, 1 + title.child(0).nodeSize, title.nodeSize - 1, Slice.empty, 0));
  }
  return tr.setStoredMarks(state.storedMarks);
}

/** The editor's extensions. `getUploadAsset` reads the host's latest uploader at drop time. */
const docEditorExtensions = (
  context: DocEditorNodeViewContextValue,
  nodeViewLayer: Layer.Layer<never>,
  getUploadAsset: () => UploadVideoAsset | undefined,
  isLocked: () => boolean,
) => [
  // The write fence of a locked editor: it refuses every change to the doc while locked.
  DocLock.configure({ isLocked }),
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
  /** `updateSeq` when the save in flight started. */
  private savingSeq = 0;
  /** Maps positions in the submitted document to the live editor until the response arrives. */
  private saveMapping: Mapping | null = null;
  // Latest PM state doc, captured on update: the destroy flush diffs from it.
  private pmDoc: Editor["state"]["doc"] | null = null;
  private autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
  // Wall-clock start of the current pending-edit window, for the max-wait
  // bound. Null whenever nothing is pending.
  private firstPendingEditAt: number | null = null;

  // Locked: not editable, and DocLock refuses every change to the doc.
  private locked: boolean;
  // True while setEditable runs: its update event is no edit.
  private switchingEditable = false;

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
    this.saved = this.snapshot();
    this.locked = input.locked === true;
    this.editor = new Editor({
      element,
      extensions: docEditorExtensions(input.context, nodeViewLayer, () => this.input.host.uploadAsset, () => this.locked),
      content: docContent(input.document),
      editable: !this.locked,
      editorProps: { attributes: EDITOR_ATTRIBUTES },
      onUpdate: ({ editor }) => this.onUpdate(editor),
      onTransaction: ({ editor, transaction, appendedTransactions }) => {
        if (this.saveMapping) {
          this.saveMapping.appendMapping(transaction.mapping);
          for (const appended of appendedTransactions) this.saveMapping.appendMapping(appended.mapping);
        }
        this.onTransaction(editor);
      },
    });
    // Main's editor (@tiptap/react) called setOptions after it mounted, which set the
    // view's attributes to exactly these and so dropped tiptap's default role="textbox".
    // Do the same, so the editor root's DOM and accessibility tree match main's.
    this.editor.setOptions({ editorProps: { attributes: EDITOR_ATTRIBUTES } });
    this.view?.addEventListener("beforeunload", this.onBeforeUnload);
    if (input.changedBlockIds) setChangedFlashIds(this.editor, input.changedBlockIds);
    if (input.host.flushRef) input.host.flushRef.current = this.flush;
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
    if (next.host.onEditorReady !== prev.host.onEditorReady) next.host.onEditorReady?.(this.editor);
    // Before the reseed: the pending text belongs to the doc it was typed in, and the lock refuses it.
    if (next.locked === true && !this.locked) commitPendingText(this.editor);
    if (next.document !== prev.document) this.reseed(next.document);
    if ((next.locked === true) !== this.locked) this.setLocked(next.locked === true);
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
    // The host can send a new version before it hears of an edit: that edit is set aside, never dropped.
    // A host can also send its saved page before the save returns: that page already holds what the save sent.
    const sent = this.saving && this.updateSeq === this.savingSeq;
    if (document.id === this.baseDoc.id && !sent) this.keepDraftForReload();
    this.baseDoc = document;
    this.cancelPendingAutoSave();
    this.firstPendingEditAt = null;
    this.hostSetContent(docContent(document));
    this.pmDoc = this.editor.state.doc;
    this.setDirty(false);
    // Clearing the error also UNPAUSES auto-save after a 409: the host's
    // reload delivered a fresh doc, so the next edit may schedule again.
    this.saveError = null;
    this.changed();
  }

  // ---- reporting -----------------------------------------------------------

  private snapshot(): SaveSnapshot {
    return {
      dirty: this.dirty,
      saving: this.saving,
      saveError: this.saveError,
      lockConflict: this.lockConflict,
      keptDraft: this.keptDraft !== null,
    };
  }

  /** Reports the save state when it differs from the last report. */
  private changed(): void {
    if (this.destroyed) return;
    const next = this.snapshot();
    const prev = this.saved;
    if (
      next.dirty === prev.dirty && next.saving === prev.saving && next.saveError === prev.saveError &&
      next.lockConflict === prev.lockConflict && next.keptDraft === prev.keptDraft
    ) return;
    this.saved = next;
    this.report({ _tag: "SaveState", save: next });
  }

  private onTransaction(editor: Editor): void {
    const slash = slashMenuData(editor.state);
    const link = linkEditorData(editor.state);
    const mention = referenceMentionData(editor.state);
    const prev = this.menus;
    if (sameSlashMenu(slash, prev.slash) && sameLinkEditor(link, prev.link) && sameReferenceMention(mention, prev.mention)) {
      return;
    }
    this.menus = { slash, link, mention };
    if (!this.destroyed) this.report({ _tag: "Menus", menus: this.menus });
  }

  /** Replaces the content on a host reseed. The lock lets it through, and it is no edit. */
  private hostSetContent(content: Record<string, unknown>): void {
    this.editor.chain().setMeta(DOC_LOCK_HOST_CHANGE, true).setContent(content, { emitUpdate: false }).run();
  }

  /**
   * Locks or unlocks the editor in place: no remount, and the doc, caret and scroll stay. Locking
   * saves what is pending first (an edit made before the lock still lands), then refuses every
   * change to the doc until unlocked.
   */
  private setLocked(locked: boolean): void {
    this.locked = locked;
    // setEditable emits an update so the node views follow it. That update changes no content.
    this.switchingEditable = true;
    try {
      this.editor.setEditable(!locked);
    } finally {
      this.switchingEditable = false;
    }
    if (locked && this.dirty) void this.flush().catch(() => {});
  }

  private onUpdate(editor: Editor): void {
    if (this.switchingEditable) return;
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
    if (!this.input.autoSave || this.destroyed) return;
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

  /** Saves the pending edits now (the Save button, Cmd/Ctrl+S and the auto-save debounce). */
  readonly save = async (): Promise<void> => {
    if (this.saving || this.destroyed) return;
    const editor = this.editor;
    // This save subsumes any pending debounce; edits arriving while it is in
    // flight start a fresh window (via the seq-counter reschedule below).
    this.cancelPendingAutoSave();
    this.firstPendingEditAt = null;
    const seqAtStart = this.updateSeq;
    this.savingSeq = seqAtStart;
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
      // Nothing is left to save, so a failed save is moot. A stale error
      // stays: the page did change elsewhere and still needs a reload.
      if (!this.saveError?.stale) this.saveError = null;
      this.changed();
      return;
    }
    this.saving = true;
    const sent = editor.state.doc;
    const edits = new Mapping();
    this.saveMapping = edits;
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
          if (result.normalization?.ops.length) {
            const tr = reconcileHeadings(editor.state, sent, edits, result.doc, result.normalization.ops);
            if (tr.docChanged && !editor.isDestroyed) editor.view.dispatch(tr);
            // preventUpdate skips onUpdate. The unmount flush still needs the corrected draft.
            this.pmDoc = editor.isDestroyed ? tr.doc : editor.state.doc;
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
          const reconciled = applyOps(this.baseDoc, ops, makeBlockId, { storedProps: true });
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
      this.saveMapping = null;
      this.saving = false;
      this.inFlightSave = null;
      settleInFlight();
      this.changed();
    }
    if (rescheduleAfter) this.scheduleAutoSave();
  };

  private paused(): boolean {
    return !this.dirty || this.saveError?.stale === true || this.lockConflict !== null;
  }

  /**
   * Host-driven flush (`flushRef`): finish the save in flight, then save what
   * is still pending. A paused save (409 / lock conflict) is not retried.
   */
  readonly flush = async (): Promise<void> => {
    if (!this.destroyed) commitPendingText(this.editor);
    if (this.inFlightSave) await this.inFlightSave;
    if (this.paused()) return;
    await this.save();
  };

  /**
   * Auto-save flush on focus loss: window blur and tab-hide are the moments a
   * debounce window would otherwise silently outlive the user's attention.
   * Paused like the debounce: a known conflict is never retried by a blur or
   * tab switch.
   */
  flushOnFocusLoss(): void {
    if (!this.input.autoSave) return;
    commitPendingText(this.editor);
    if (this.paused()) return;
    void this.save();
  }

  // ---- the set-aside draft -------------------------------------------------

  /** Sets the draft aside before a reload replaces it with the fresh page. */
  keepDraftForReload(): void {
    if (!this.dirty) return;
    this.keptDraft = this.editor.getJSON() as Record<string, unknown>;
    this.changed();
  }

  /** A user action: the set-aside draft replaces the page, and saves with the fresh hash. */
  useKeptDraft(): void {
    const draft = this.keptDraft;
    // A locked editor refuses the change: keep the draft until the lock ends.
    if (draft === null || this.locked) return;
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
   * editor itself. With a save in flight, the flush waits for it: only then
   * are the baseline and the host's page hash the ones the server has.
   */
  destroy(): void {
    if (this.destroyed) return;
    if (this.input.autoSave) {
      // The session ends here: a first edit must not ask for a draft lock now.
      this.hasAcquired = true;
      commitPendingText(this.editor);
    }
    this.cancelPendingAutoSave();
    if (this.inFlightSave) void this.inFlightSave.then(() => this.flushAtEnd());
    else this.flushAtEnd();
    this.destroyed = true;
    this.acquireToken++;
    if (this.heartbeat !== null) clearInterval(this.heartbeat);
    this.heartbeat = null;
    this.view?.removeEventListener("beforeunload", this.onBeforeUnload);
    if (this.input.host.flushRef?.current === this.flush) this.input.host.flushRef.current = null;
    this.editor.destroy();
  }

  /** The last flush and lock release. It reads `pmDoc`, because the editor can be gone by now. */
  private flushAtEnd(): void {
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
  }
}

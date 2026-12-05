import { BrowserHost } from '@effect/ui/html';
import { Effect, Exit, Layer, Scope } from 'effect';
import { DocsBackend, type AcquireDraftLockResult, type DocsClient } from '../../docs-viewer/src/client';
import type { DocBlockSaveResult } from '../../docs-viewer/src/render/DocBlockRenderer';
import type { AppEmbedHost, AppEmbedRef } from '../../docs-viewer/src/components/rich-text/app-embed-host';
import type { DocEditorSaveState } from '../../docs-viewer/src/editor/DocEditor';
import type { DocEditorHost } from '../../docs-viewer/src/editor/doc-editor-session';
import type { DocEditorNodeViewContextValue } from '../../docs-viewer/src/editor/views/node-view-context';
import type { DocPeekEmbeds, DocPeekPanelProps } from '../../docs-viewer/src/peek/DocPeekPanel';
import { DOC_PEEK_CLOSE_EVENT, type DocBundle } from '../../docs-viewer/src/peek/peek-state';
import type { SpectreRef } from '../../docs-model/src/spectre-ref';
import { resolveBundleAssetSrc, resolveBundleCanvasSrc, resolveBundleSequenceSrc } from '../../docs-viewer/src/render/bundle-src';
import type { DocDocument } from '../../docs-model/src/doc-schema';
import type { DocOp } from '../../docs-model/src/doc-ops';
import { loadPublishedFonts } from './browser-fonts';
import { HttpError, makeDraftApi } from './draft-api';
import { DraftEditorHost, type DraftEditorHostEvents, type DraftEditorHostProps } from './DraftEditorHost';
import { DraftPeekColumn } from './DraftPeekColumn';
import { ProxyCanvas } from './ProxyCanvas';
import { ProxySequence } from './ProxySequence';

/**
 * Local draft editor for static-site hosts: mounts the Docs app's DocEditor
 * (Notion-style auto-save) over a same-origin proxy of one project's Docs
 * `/api`. Deployed pages never load this entry; they stay static HTML.
 */
export type DraftEditorStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'conflict' | 'locked';
export type { AppEmbedHost, AppEmbedRef, DocBundle, SpectreRef };
/** Dispatch on `document` to close the side peek, e.g. from a host that owns Escape. */
export { DOC_PEEK_CLOSE_EVENT };
export type DraftEditorOptions = {
  /** Same-origin base URL proxying the project's Docs `/api` (no trailing slash needed). */
  api: string;
  /** Docs-root-relative bundle path, e.g. `publishing-proof`. */
  path: string;
  projectId?: string;
  onStatus?: (state: DraftEditorStatus, detail?: string) => void;
  /** Resolves `app-embed` blocks to URLs. Omit it, or return null, and the block shows "App not available here". */
  appEmbeds?: AppEmbedHost;
  /**
   * Mounts the docs-viewer side peek beside the editor: a plain click on a
   * doc reference opens it read-only in a right drawer. Absent, the editor
   * mounts no peek panel and reference clicks only send their event.
   */
  peek?: boolean;
  /** Full navigation to a ref: Cmd-click, Ctrl-click, a source ref, Open in full, or a peek that cannot load. */
  onNavigate?: (ref: SpectreRef) => void;
  /** Loads a peeked ref instead of this project's `bundle` route, so refs to other projects can peek. */
  loadPeek?: (ref: SpectreRef) => Promise<DocBundle | null>;
  /** The host handles Escape and closes the peek with DOC_PEEK_CLOSE_EVENT; the panel adds no Escape listener. */
  hostOwnsEscape?: boolean;
  /** Reports when the peek opens or closes, so the host can hide competing docked UI. */
  onPeekOpenChange?: (open: boolean) => void;
  /**
   * A host element, outside the editor, that holds the peek panel (with
   * `peek`). The panel mounts into it as its own root, so it can sit at page
   * level beside the reading column instead of inside its width. It renders
   * as a page column (DocPeekPanel layout "page"): no frame and no header
   * bar, Open in full and Close in a pinned row above the scroll, and the
   * title first in the scroll. The host gives the element its place, height
   * and surface. Absent, the panel mounts beside the editor as a sticky flex
   * sibling with a header bar.
   */
  peekContainer?: HTMLElement;
  /**
   * Whether the doc takes edits when it mounts (default true). False mounts
   * it locked, as `setEditable(false)` leaves it, and it is never editable on
   * the way there. `setEditable` changes it later.
   */
  editable?: boolean;
};
/**
 * `flush()` saves pending edits now and resolves once every save and lock
 * release it started has settled. `destroy()` unmounts at once (the editor's
 * unmount flush starts the final save) and resolves once that save and the
 * draft-lock release have settled. Neither ever rejects: a failure is logged
 * with its reason, and callers may ignore the promise.
 */
export type DraftEditorHandle = {
  reload(): Promise<void>;
  flush(): Promise<void>;
  destroy(): Promise<void>;
  /**
   * Turns editing on or off. Off locks the doc: it keeps its DOM and its
   * `doc:` and `block:` ids, and stays readable, selectable and scrollable,
   * but from this call on nothing the user does changes it or starts a save.
   * That holds for typing, an IME, task toggles, table controls, a menu still
   * on screen, "Use my draft" and an upload that finishes late. The lock ends
   * what was in progress: it cancels an IME composition, closes an open menu
   * and saves the edits made before it. `reload()` still brings a server
   * write into a locked doc. The choice holds across `reload()` and an editor
   * remount.
   */
  setEditable(editable: boolean): void;
};

const isAbsoluteUrl = (src: string) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(src);
const reason = (error: unknown) => error instanceof Error ? error.message : String(error);

// Each mount is its own Effect UI root: the key keeps its element ids apart from the others on the page.
let mounts = 0;

/**
 * Replaces `container`'s children with the Docs editor for `path`. Rejects
 * (leaving the container untouched) when the initial bundle cannot load.
 */
export async function mountDraftEditor(container: HTMLElement, options: DraftEditorOptions): Promise<DraftEditorHandle> {
  const { path, onStatus, appEmbeds } = options;
  // Embedded diagrams measure text: load the measured fonts (they re-lay out when they arrive).
  void loadPublishedFonts();
  const projectId = options.projectId ?? 'local';
  const api = makeDraftApi(options.api);
  const bundle = await Effect.runPromise(api.bundle(path).pipe(
    Effect.tapError((error) => Effect.sync(() => onStatus?.('error', error.message))),
  ));
  let doc: DocDocument = bundle.doc;
  let hash = bundle.doc_hash;
  let editorState: DocEditorSaveState = 'saved';
  // Why the editor last reported "error": DocEditor folds stale saves and
  // lock conflicts into one state, while the host contract distinguishes them.
  let failure: { status: 'conflict' | 'locked' | 'error'; detail: string } | null = null;
  let lockHeldBy: string | null = null;
  let destroyed = false;
  let lastReported = '';
  let editable = options.editable ?? true;
  // The editor session fills this with its `setEditable`: the edit lock is the session's.
  const setEditableRef: { current: ((editable: boolean) => void) | null } = { current: null };

  const report = () => {
    if (destroyed) return;
    let status: DraftEditorStatus = editorState;
    let detail: string | undefined;
    if (editorState === 'error') {
      if (lockHeldBy) { status = 'locked'; detail = `Draft lock held by another session until ${lockHeldBy}.`; }
      else if (failure) { status = failure.status; detail = failure.detail; }
    }
    const key = `${status}\u0000${detail ?? ''}`;
    if (key === lastReported) return;
    lastReported = key;
    onStatus?.(status, detail);
  };
  // Every save and lock release in flight, so flush() and destroy() can
  // resolve only after the last one settles. Failures after destroy() have
  // no status UI left, so they are logged with their reason instead.
  const pending = new Set<Promise<unknown>>();
  const track = <T>(promise: Promise<T>, what: string, failed?: (value: T) => string | null): Promise<T> => {
    pending.add(promise);
    promise.then(
      value => {
        pending.delete(promise);
        const why = failed?.(value);
        if (why && destroyed) console.warn(`[docs-publish] ${what} for ${path} failed: ${why}`);
      },
      error => {
        pending.delete(promise);
        if (destroyed) console.warn(`[docs-publish] ${what} for ${path} failed: ${reason(error)}`);
      },
    );
    return promise;
  };
  // A settled save can start a lock release in its continuation, so drain
  // until nothing new appears.
  const settle = async () => {
    while (pending.size > 0) await Promise.allSettled([...pending]);
  };
  const flushRef: { current: (() => Promise<void>) | null } = { current: null };

  const trackLock = (result: AcquireDraftLockResult) => {
    lockHeldBy = result.ok ? null : result.heldBy.expiresAt;
    return result;
  };

  const client: DocsClient = {
    getDocsTree: (_projectId, treeOptions) => Effect.runPromise(api.tree(treeOptions?.signal)),
    getDocBundle: (_projectId, bundlePath) => Effect.runPromise(api.bundle(bundlePath).pipe(
      Effect.map((payload) => payload.document_path === undefined ? { doc: payload.doc } : { doc: payload.doc, documentPath: payload.document_path }),
      Effect.orElseSucceed(() => null),
    )),
    // DocEditor mints a per-mount lock id; substitute the tab id so locks and ops agree.
    acquireDraftLock: (_projectId, lockPath, kind) => Effect.runPromise(api.acquire(lockPath, kind)).then(trackLock),
    heartbeatDraftLock: (_projectId, lockPath, kind) => Effect.runPromise(api.heartbeat(lockPath, kind)).then(trackLock),
    releaseDraftLock: (_projectId, lockPath, kind) => track(Effect.runPromise(api.release(lockPath, kind)), 'draft-lock release'),
  };

  let root: { readonly setProps: (props: DraftEditorHostProps) => void } | undefined;
  const render = () => {
    if (!destroyed) root?.setProps({ ...props, document: doc });
  };

  const applyOps = (ops: DocOp[]): Promise<DocBlockSaveResult> => Effect.runPromise(api.ops(path, ops, hash).pipe(
    Effect.match({
      onSuccess: (response): DocBlockSaveResult => {
        hash = response.hash;
        doc = response.doc;
        failure = null;
        render();
        // Returning the server doc (the same object now passed as `document`)
        // advances DocEditor's diff baseline without resetting the caret.
        return response.normalization ? { ok: true, doc: response.doc, normalization: response.normalization } : { ok: true, doc: response.doc };
      },
      onFailure: (error): DocBlockSaveResult => {
        if (error instanceof HttpError && (error.status === 409 || error.status === 428)) {
          failure = { status: 'conflict', detail: 'Document changed elsewhere. Reload to continue; your edits are kept until then.' };
          return { ok: false, stale: true, message: 'Document changed elsewhere.' };
        }
        if (error instanceof HttpError && error.status === 423) {
          failure = { status: 'locked', detail: 'Another session holds the draft lock for this document.' };
          return { ok: false, stale: false, message: 'Another session holds the draft lock for this document.' };
        }
        failure = { status: 'error', detail: error.message };
        return { ok: false, stale: false, message: error.message };
      },
    }),
  ));

  const loadAndSeed = (force: boolean) => Effect.runPromise(api.bundle(path)).then(next => {
    if (destroyed) return;
    if (!force && (next.doc_hash === hash || editorState !== 'saved')) return;
    hash = next.doc_hash;
    doc = next.doc;
    failure = null;
    render();
  });

  const host: DocEditorHost = {
    applyOps: (ops) => track(applyOps(ops), 'save', result => result.ok ? null : result.message),
    uploadAsset: (file) => Effect.runPromise(api.uploadVideo(path, file)).then(({ src }) => ({ src })),
    flushRef,
    isEditable: () => editable,
    setEditableRef,
  };
  const context: DocEditorNodeViewContextValue = {
    renderCanvas: (h, input) => {
      const src = input.src ? resolveBundleCanvasSrc(path, input.src) : undefined;
      return ProxyCanvas(h, { key: `canvas:${input.id}:${src ?? ''}`, props: { ...input, api, src } });
    },
    renderSequence: (h, input) => {
      const src = input.src ? resolveBundleSequenceSrc(path, input.src) : undefined;
      return ProxySequence(h, { key: `sequence:${input.id}:${src ?? ''}`, props: { ...input, api, src } });
    },
    resolveAssetSrc: (src) => isAbsoluteUrl(src) ? src : api.url(`asset?path=${encodeURIComponent(resolveBundleAssetSrc(path, src))}`),
    appEmbeds,
  };
  // The renderer hands a peeked doc's embeds srcs already bundle-canonical.
  const embeds: DocPeekEmbeds = {
    renderCanvas: (h, embed) => ProxyCanvas(h, {
      key: `canvas:${embed.id}:${embed.src ?? ''}`,
      props: { api, id: embed.id, canvasId: embed.canvasId, src: embed.src, view: embed.view, title: embed.title },
    }),
    renderSequence: (h, embed) => ProxySequence(h, {
      key: `sequence:${embed.id}:${embed.src ?? ''}`,
      props: { api, id: embed.id, sequenceId: embed.sequenceId, src: embed.src, title: embed.title },
    }),
  };
  const peekContainer = options.peek ? options.peekContainer : undefined;
  const peek: DocPeekPanelProps | null = options.peek
    ? {
      projectId,
      layout: peekContainer ? 'page' : 'drawer',
      // The panel canonicalizes a peeked doc's srcs against its own path first.
      resolveAssetSrc: (src: string) => isAbsoluteUrl(src) ? src : api.url(`asset?path=${encodeURIComponent(src)}`),
      embeds,
      ...(options.loadPeek ? { loadPeek: options.loadPeek } : {}),
      ...(options.hostOwnsEscape !== undefined ? { hostOwnsEscape: options.hostOwnsEscape } : {}),
    }
    : null;
  const props: DraftEditorHostProps = { document: doc, projectId, path, client, host, context, peek };

  const onEmit = (event: DraftEditorHostEvents) => {
    switch (event._tag) {
      case 'SaveStateChanged': editorState = event.state; return report();
      // Explicit "Reload doc" from the stale banner discards the local draft, as in the Docs app.
      case 'RequestedReload': return void loadAndSeed(true).catch(error => onStatus?.('error', reason(error)));
      case 'RequestedNavigate': return options.onNavigate?.(event.ref);
      case 'PeekOpened': return options.onPeekOpenChange?.(true);
      case 'PeekClosed': return options.onPeekOpenChange?.(false);
    }
  };

  const key = `draft-editor-${++mounts}`;
  const scope = Scope.makeUnsafe('sequential');
  container.replaceChildren();
  container.classList.add('docs-draft-editor');
  root = await Effect.runPromise(Effect.gen(function* () {
    // The platform service of both roots: the side peek loads through the DocsClient.
    const services = yield* Layer.build(DocsBackend.layer(client));
    // The peek column first: its document listeners start before the editor shows a reference chip.
    if (peek && peekContainer) {
      yield* BrowserHost.mountEffect(DraftPeekColumn, peek, peekContainer, { head: false, key: `${key}-peek`, onEmit }).pipe(Effect.provideContext(services));
    }
    return yield* BrowserHost.mountEffect(DraftEditorHost, props, container, { head: false, key, onEmit }).pipe(Effect.provideContext(services));
  }).pipe(Scope.provide(scope)));

  let destroying: Promise<void> | null = null;
  return {
    setEditable(next) {
      editable = next;
      if (!destroyed) setEditableRef.current?.(next);
    },
    async reload() {
      if (destroyed || editorState !== 'saved') return;
      await loadAndSeed(false);
    },
    async flush() {
      try {
        await flushRef.current?.();
      } catch (error) {
        console.warn(`[docs-publish] flush for ${path} failed: ${reason(error)}`);
      }
      await settle();
    },
    destroy() {
      if (destroying) return destroying;
      // Unmount first: DocEditor's unmount flush still saves pending edits
      // (starting the request, which `track` picks up).
      const unmounted = Effect.runPromise(Scope.close(scope, Exit.void)).catch(error => {
        console.warn(`[docs-publish] destroy for ${path} failed: ${reason(error)}`);
      });
      destroyed = true;
      container.classList.remove('docs-draft-editor');
      destroying = unmounted.then(settle);
      return destroying;
    },
  };
}

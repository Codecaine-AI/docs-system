import { UiSchema } from '@effect/ui';
import { Html } from '@effect/ui/html';
import { SpectreRef } from '@codecaine-ai/docs-model/spectre-ref';
import { Schema } from 'effect';
import type { DocsClient } from '../../docs-viewer/src/client';
import type { DocDocument } from '../../docs-model/src/doc-schema';
import { DocEditor, DocEditorSaveStateData } from '../../docs-viewer/src/editor/DocEditor';
import type { DocEditorHost } from '../../docs-viewer/src/editor/doc-editor-session';
import { DocEditorNodeViewContext } from '../../docs-viewer/src/editor/views/node-view-context';
import { DocPeekPanel, DocPeekPanelProps } from '../../docs-viewer/src/peek/DocPeekPanel';

// Host data the editor reads by reference: each compares by identity.
const DocDocumentData = Schema.declare((value: unknown): value is DocDocument => typeof value === 'object' && value !== null);
const DocsClientData = Schema.declare((value: unknown): value is DocsClient => typeof value === 'object' && value !== null);
const DocEditorHostData = Schema.declare((value: unknown): value is DocEditorHost => typeof value === 'object' && value !== null);

export const DraftEditorHostProps = Schema.Struct({
  /** The doc as the server last returned it. A new object reseeds the editor unless it is our own save reflected back. */
  document: DocDocumentData,
  projectId: Schema.String,
  /** The docs-root-relative bundle path. */
  path: Schema.String,
  client: DocsClientData,
  /** The save route, the uploader and the flush handle. Keep its identity. */
  host: DocEditorHostData,
  /** The node views' canvas, sequence, asset and app-embed wiring. Keep its identity. */
  context: DocEditorNodeViewContext,
  /**
   * The side peek, or null for none. Layout "drawer" draws it here, beside the
   * editor. Layout "page" means the host's own element holds it
   * (DraftPeekColumn): the editor keeps the column classes only.
   */
  peek: Schema.NullOr(DocPeekPanelProps),
  /** Locked: the editor refuses every change to the doc (mountDraftEditor's `locked`). */
  locked: Schema.Boolean,
});
export type DraftEditorHostProps = typeof DraftEditorHostProps.Type;

/** The editor's save reports and the side peek's events, for mountDraftEditor's options. */
export const DraftEditorHostEvents = UiSchema.TaggedEnum({
  SaveStateChanged: { state: DocEditorSaveStateData },
  RequestedReload: {},
  RequestedNavigate: { ref: SpectreRef },
  PeekOpened: {},
  PeekClosed: {},
});
export type DraftEditorHostEvents = typeof DraftEditorHostEvents.Type;

/** The peek's events as the host's (DraftPeekColumn maps its panel the same way). */
export const peekEvents = {
  RequestedNavigate: ({ ref }: { readonly ref: SpectreRef }) => DraftEditorHostEvents.RequestedNavigate({ ref }),
  Opened: () => DraftEditorHostEvents.PeekOpened(),
  Closed: () => DraftEditorHostEvents.PeekClosed(),
};

/**
 * The local draft editor: the Docs app's DocEditor in auto-save mode, and
 * with `peek` the side peek. It holds no state: it passes every child event on.
 */
export const DraftEditorHost = Html.component({
  name: 'DraftEditorHost',
  props: DraftEditorHostProps,
  model: Schema.Null,
  message: DraftEditorHostEvents,
  events: DraftEditorHostEvents,
}).make({
  init: () => null,
  update: ($, event) => $.emit(event),
  view: (h) => {
    const { document, projectId, path, client, host, context, peek, locked } = h.props;
    const editor = h.div.key('editor').class(peek ? 'docs-markdown min-w-0 flex-1' : 'docs-markdown').children(
      DocEditor(h, {
        props: {
          document,
          projectId,
          documentPath: path,
          autoSave: true,
          autoSaveDelayMs: null,
          changedBlockIds: null,
          context,
          client,
          host,
          canReload: true,
          locked,
        },
        onEmit: {
          SaveStateChanged: ({ state }) => DraftEditorHostEvents.SaveStateChanged({ state }),
          RequestedReload: () => DraftEditorHostEvents.RequestedReload(),
        },
      }),
    );
    if (peek === null || peek.layout === 'page') return editor;
    // The peek is a push drawer: a flex sibling of the doc column. It sticks
    // to the top of the host's scroll area at viewport height
    // (--docs-peek-height), so it stays in view while the doc scrolls.
    return h.div.class('flex items-start').children(
      editor,
      h.div.key('peek').class('sticky top-0 flex h-[var(--docs-peek-height,100vh)] shrink-0').children(
        DocPeekPanel(h, { props: peek, onEmit: peekEvents }),
      ),
    );
  },
});

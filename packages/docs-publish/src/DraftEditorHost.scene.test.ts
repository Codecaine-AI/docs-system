// The draft editor passes its editor's save reports and its side peek's events
// on to mountDraftEditor, and draws the peek beside the editor only in the
// drawer layout. editor.test.ts and editor.browser.test.ts cover the mounted editor.
import { describe, expect, test } from 'bun:test';
import { Locator, Scene } from '@effect/ui/testing';
import { Effect, type Scope } from 'effect';
import type { DocDocument } from '../../docs-model/src/doc-schema';
import { DocEditor, DocEditorEvents } from '../../docs-viewer/src/editor/DocEditor';
import { DocPeekPanel, DocPeekPanelEvents } from '../../docs-viewer/src/peek/DocPeekPanel';
import { DraftEditorHost, DraftEditorHostEvents, type DraftEditorHostProps } from './DraftEditorHost';

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));
const document: DocDocument = { schemaVersion: 1, id: 'proof', title: 'Proof', root: 'root', blocks: { root: { id: 'root', type: 'paragraph', props: {}, children: [] } } };
const props = (peek: DraftEditorHostProps['peek']): DraftEditorHostProps => ({
  document,
  projectId: 'local',
  path: 'proof',
  client: { getDocsTree: async () => ({ tree: [] }) },
  host: { applyOps: async () => ({ ok: true }) },
  context: {},
  peek,
});
const ref = { kind: 'doc' as const, path: 'guides/target' };

describe('DraftEditorHost', () => {
  test('scene: the editor alone is the docs-markdown column, and its reports go to the host', () =>
    run(Effect.gen(function* () {
      const s = yield* Scene.make(DraftEditorHost, props(null));
      s.expect(Locator.className('docs-markdown')).toExist();
      s.expect(Locator.className('min-w-0')).toBeAbsent();
      s.childEmit(DocEditor, DocEditorEvents.SaveStateChanged({ state: 'dirty' }))
        .emitted(DraftEditorHostEvents.SaveStateChanged({ state: 'dirty' }))
        .childEmit(DocEditor, DocEditorEvents.RequestedReload())
        .emitted(DraftEditorHostEvents.RequestedReload());
    })));

  test('scene: the drawer sits beside the editor and passes the peek events on', () =>
    run(Effect.gen(function* () {
      const s = yield* Scene.make(DraftEditorHost, props({ projectId: 'local', layout: 'drawer' }));
      s.expect(Locator.className('items-start')).toExist();
      s.expect(Locator.and(Locator.className('docs-markdown'), Locator.className('flex-1'))).toExist();
      s.childEmit(DocPeekPanel, DocPeekPanelEvents.Opened())
        .emitted(DraftEditorHostEvents.PeekOpened())
        .childEmit(DocPeekPanel, DocPeekPanelEvents.RequestedNavigate({ ref }))
        .emitted(DraftEditorHostEvents.RequestedNavigate({ ref }))
        .childEmit(DocPeekPanel, DocPeekPanelEvents.Closed())
        .emitted(DraftEditorHostEvents.PeekClosed());
    })));

  test('scene: in the page layout the panel is not drawn here, and the editor keeps the column classes', () =>
    run(Effect.gen(function* () {
      const s = yield* Scene.make(DraftEditorHost, props({ projectId: 'local', layout: 'page' }));
      s.expect(Locator.and(Locator.className('docs-markdown'), Locator.className('flex-1'))).toExist();
      s.expect(Locator.className('items-start')).toBeAbsent();
      expect(() => s.childEmit(DocPeekPanel, DocPeekPanelEvents.Opened())).toThrow();
    })));
});

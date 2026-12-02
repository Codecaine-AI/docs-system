// The draft editor's peek column, in the host's element: the panel inside the
// editor's scope wrapper, with its events passed on as the editor's own.
import { describe, test } from 'bun:test';
import { Locator, Scene } from '@effect/ui/testing';
import { Effect, type Scope } from 'effect';
import { DocPeekPanel, DocPeekPanelEvents } from '../../docs-viewer/src/peek/DocPeekPanel';
import { DraftEditorHostEvents } from './DraftEditorHost';
import { DraftPeekColumn } from './DraftPeekColumn';

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));
const ref = { kind: 'doc' as const, path: 'guides/target' };

describe('DraftPeekColumn', () => {
  test('scene: the panel in the editor scope wrapper, with its events passed on', () =>
    run(Effect.gen(function* () {
      const s = yield* Scene.make(DraftPeekColumn, { projectId: 'local', layout: 'page' });
      s.expect(Locator.and(Locator.className('docs-draft-editor'), Locator.className('h-full'))).toExist();
      s.childEmit(DocPeekPanel, DocPeekPanelEvents.Opened())
        .emitted(DraftEditorHostEvents.PeekOpened())
        .childEmit(DocPeekPanel, DocPeekPanelEvents.RequestedNavigate({ ref }))
        .emitted(DraftEditorHostEvents.RequestedNavigate({ ref }))
        .childEmit(DocPeekPanel, DocPeekPanelEvents.Closed())
        .emitted(DraftEditorHostEvents.PeekClosed());
    })));
});

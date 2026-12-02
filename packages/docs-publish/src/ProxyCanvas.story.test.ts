// The draft editor's canvas embed: it loads a sidecar until the document or its
// error is in, and a block with no src needs no load. The load itself is
// covered by editor.test.ts against a stubbed `/api`.
import { describe, expect, test } from 'bun:test';
import { Locator, Scene, Story } from '@effect/ui/testing';
import { Effect, type Scope } from 'effect';
import { syntheticInteractiveCanvas } from '../../docs-workbench/web/src/shared/_components/CanvasEmbed/synthetic-canvas';
import { StandaloneCanvasEmbed, StandaloneCanvasEmbedEvents } from '../../docs-workbench/web/src/shared/_components/CanvasEmbed';
import { makeDraftApi } from './draft-api';
import { ProxyCanvas, ProxyCanvasMessage } from './ProxyCanvas';

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));
const api = makeDraftApi('/api');

describe('ProxyCanvas', () => {
  test('story: a sidecar loads until its document or its error is in', () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(ProxyCanvas, { api, id: 'c', src: 'a/flow.canvas.json' });
      expect(s.subscriptions).toHaveLength(1);
      s.send(ProxyCanvasMessage.SucceededLoadProxyCanvas({ document: syntheticInteractiveCanvas }));
      expect(s.model).toEqual({ document: syntheticInteractiveCanvas, error: null });
      expect(s.subscriptions).toEqual([]);

      const failed = yield* Story.make(ProxyCanvas, { api, id: 'c', src: 'a/bad.canvas.json' });
      failed.send(ProxyCanvasMessage.FailedLoadProxyCanvas({ reason: 'HTTP 404' }));
      expect(failed.model).toEqual({ document: null, error: 'HTTP 404' });
      expect(failed.subscriptions).toEqual([]);
    })));

  test('story: a block with no src loads nothing', () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(ProxyCanvas, { api, id: 'c', canvasId: 'central' });
      expect(s.subscriptions).toEqual([]);
    })));

  test('scene: a sidecar shows the loading card, and a block with no src the Docs embed', () =>
    run(Effect.gen(function* () {
      const loading = yield* Scene.make(ProxyCanvas, { api, id: 'c', src: 'a/flow.canvas.json' });
      loading.expect(Locator.text('Loading canvas...')).toExist();
      const central = yield* Scene.make(ProxyCanvas, { api, id: 'c', canvasId: 'central' });
      central.childEmit(StandaloneCanvasEmbed, StandaloneCanvasEmbedEvents.ClosedViewer());
    })));
});

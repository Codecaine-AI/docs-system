// The draft editor's canvas embed: it lazily loads the canvas viewer chunk (and
// a sidecar when `src` is set) until the embed/document or error is in. The
// live fetch itself is covered by editor.test.ts against a stubbed `/api`.
import { describe, expect, test } from 'bun:test';
import { Locator, Scene, Story, TestHost } from '@effect/ui/testing';
import { Effect, type Scope } from 'effect';
import { syntheticInteractiveCanvas } from '../../docs-workbench/web/src/shared/_components/CanvasEmbed/synthetic-canvas';
import { StandaloneCanvasEmbed } from '../../docs-workbench/web/src/shared/_components/CanvasEmbed';
import { makeDraftApi } from './draft-api';
import { ProxyCanvas, ProxyCanvasMessage } from './ProxyCanvas';

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));
const api = makeDraftApi('/api');

describe('ProxyCanvas', () => {
  test('story: a sidecar loads until its document and embed or its error is in', () =>
    run(Effect.gen(function* () {
      const embed = { render: StandaloneCanvasEmbed };
      const s = yield* Story.make(ProxyCanvas, { api, id: 'c', src: 'a/flow.canvas.json' });
      expect(s.subscriptions).toHaveLength(1);
      s.send(ProxyCanvasMessage.SucceededLoadProxyCanvas({ document: syntheticInteractiveCanvas, embed }));
      expect(s.model).toEqual({ document: syntheticInteractiveCanvas, embed, error: null });
      expect(s.subscriptions).toEqual([]);

      const failed = yield* Story.make(ProxyCanvas, { api, id: 'c', src: 'a/bad.canvas.json' });
      failed.send(ProxyCanvasMessage.FailedLoadProxyCanvas({ reason: 'HTTP 404' }));
      expect(failed.model).toEqual({ document: null, embed: null, error: 'HTTP 404' });
      expect(failed.subscriptions).toEqual([]);
    })));

  test('story: a block with no src loads only the lazy canvas embed chunk', () =>
    run(Effect.gen(function* () {
      const embed = { render: StandaloneCanvasEmbed };
      const s = yield* Story.make(ProxyCanvas, { api, id: 'c', canvasId: 'central' });
      expect(s.subscriptions).toHaveLength(1);
      s.send(ProxyCanvasMessage.LoadedProxyCanvasEmbed({ embed }));
      expect(s.model).toEqual({ document: null, embed, error: null });
      expect(s.subscriptions).toEqual([]);
    })));

  test('scene: shows the loading card before the chunk resolves, and mounts the Docs embed once loaded', () =>
    run(Effect.gen(function* () {
      const loading = yield* Scene.make(ProxyCanvas, { api, id: 'c', src: 'a/flow.canvas.json' });
      loading.expect(Locator.text('Loading canvas...')).toExist();
      const central = yield* Scene.make(ProxyCanvas, { api, id: 'c', canvasId: 'central' });
      central.expect(Locator.text('Loading canvas...')).toExist();

      const mounted = yield* TestHost.mount(ProxyCanvas, { api, id: 'c', canvasId: 'central' }).pipe(
        Effect.tap(() => TestHost.settle),
        Effect.provide(TestHost.layer()),
      );
      expect(mounted.text()).not.toContain('Loading canvas...');
      expect(mounted.text()).not.toContain('Canvas failed to load');
    })));
});

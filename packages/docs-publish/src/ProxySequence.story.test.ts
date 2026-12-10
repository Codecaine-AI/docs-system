// The draft editor's sequence embed: it lazily loads the sequence viewer chunk
// (and a sidecar when `src` is set) until the embed/document or error is in.
// The live fetch itself is covered by editor.test.ts against a stubbed `/api`.
import { describe, expect, test } from 'bun:test';
import { Locator, Scene, Story, TestHost } from '@effect/ui/testing';
import { Effect, type Scope } from 'effect';
import { loginFlow } from '@codecaine-ai/sequence';
import { StandaloneSequenceEmbed } from '../../docs-workbench/web/src/shared/_components/SequenceEmbed';
import { makeDraftApi } from './draft-api';
import { ProxySequence, ProxySequenceMessage } from './ProxySequence';

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));
const api = makeDraftApi('/api');

describe('ProxySequence', () => {
  test('story: a sidecar loads until its document and embed or its error is in', () =>
    run(Effect.gen(function* () {
      const embed = { render: StandaloneSequenceEmbed };
      const s = yield* Story.make(ProxySequence, { api, id: 'c', src: 'a/flow.sequence.json' });
      expect(s.subscriptions).toHaveLength(1);
      s.send(ProxySequenceMessage.SucceededLoadProxySequence({ document: loginFlow, embed }));
      expect(s.model).toEqual({ document: loginFlow, embed, error: null });
      expect(s.subscriptions).toEqual([]);

      const failed = yield* Story.make(ProxySequence, { api, id: 'c', src: 'a/bad.sequence.json' });
      failed.send(ProxySequenceMessage.FailedLoadProxySequence({ reason: 'HTTP 404' }));
      expect(failed.model).toEqual({ document: null, embed: null, error: 'HTTP 404' });
      expect(failed.subscriptions).toEqual([]);
    })));

  test('story: a block with no src loads only the lazy sequence embed chunk', () =>
    run(Effect.gen(function* () {
      const embed = { render: StandaloneSequenceEmbed };
      const s = yield* Story.make(ProxySequence, { api, id: 'c', sequenceId: 'central' });
      expect(s.subscriptions).toHaveLength(1);
      s.send(ProxySequenceMessage.LoadedProxySequenceEmbed({ embed }));
      expect(s.model).toEqual({ document: null, embed, error: null });
      expect(s.subscriptions).toEqual([]);
    })));

  test('scene: shows the loading card before the chunk resolves, and mounts the Docs embed once loaded', () =>
    run(Effect.gen(function* () {
      const loading = yield* Scene.make(ProxySequence, { api, id: 'c', src: 'a/flow.sequence.json' });
      loading.expect(Locator.text('Loading sequence...')).toExist();
      const central = yield* Scene.make(ProxySequence, { api, id: 'c', sequenceId: 'central' });
      central.expect(Locator.text('Loading sequence...')).toExist();

      const mounted = yield* TestHost.mount(ProxySequence, { api, id: 'c', sequenceId: 'central' }).pipe(
        Effect.tap(() => TestHost.settle),
        Effect.provide(TestHost.layer()),
      );
      expect(mounted.text()).not.toContain('Loading sequence...');
      expect(mounted.text()).not.toContain('Sequence failed to load');
    })));
});

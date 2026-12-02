// The draft editor's sequence embed: it loads a sidecar until the document or its
// error is in, and a block with no src needs no load. The load itself is
// covered by editor.test.ts against a stubbed `/api`.
import { describe, expect, test } from 'bun:test';
import { Locator, Scene, Story } from '@effect/ui/testing';
import { Effect, type Scope } from 'effect';
import { loginFlow } from '@codecaine-ai/sequence';
import { StandaloneSequenceEmbed, StandaloneSequenceEmbedEvents } from '../../docs-workbench/web/src/shared/_components/SequenceEmbed';
import { makeDraftApi } from './draft-api';
import { ProxySequence, ProxySequenceMessage } from './ProxySequence';

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));
const api = makeDraftApi('/api');

describe('ProxySequence', () => {
  test('story: a sidecar loads until its document or its error is in', () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(ProxySequence, { api, id: 'c', src: 'a/flow.sequence.json' });
      expect(s.subscriptions).toHaveLength(1);
      s.send(ProxySequenceMessage.SucceededLoadProxySequence({ document: loginFlow }));
      expect(s.model).toEqual({ document: loginFlow, error: null });
      expect(s.subscriptions).toEqual([]);

      const failed = yield* Story.make(ProxySequence, { api, id: 'c', src: 'a/bad.sequence.json' });
      failed.send(ProxySequenceMessage.FailedLoadProxySequence({ reason: 'HTTP 404' }));
      expect(failed.model).toEqual({ document: null, error: 'HTTP 404' });
      expect(failed.subscriptions).toEqual([]);
    })));

  test('story: a block with no src loads nothing', () =>
    run(Effect.gen(function* () {
      const s = yield* Story.make(ProxySequence, { api, id: 'c', sequenceId: 'central' });
      expect(s.subscriptions).toEqual([]);
    })));

  test('scene: a sidecar shows the loading card, and a block with no src the Docs embed', () =>
    run(Effect.gen(function* () {
      const loading = yield* Scene.make(ProxySequence, { api, id: 'c', src: 'a/flow.sequence.json' });
      loading.expect(Locator.text('Loading sequence...')).toExist();
      const central = yield* Scene.make(ProxySequence, { api, id: 'c', sequenceId: 'central' });
      central.childEmit(StandaloneSequenceEmbed, StandaloneSequenceEmbedEvents.ClosedViewer());
    })));
});

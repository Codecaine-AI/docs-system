// A published post is the workbench doc surface around the read renderer, with
// the post's host. publish.test.ts covers the rendered HTML of whole posts.
import { describe, test } from 'bun:test';
import { Locator, Scene } from '@effect/ui/testing';
import { Effect, type Scope } from 'effect';
import type { DocDocument } from '../../docs-model/src/doc-schema';
import { DocBlockRenderer } from '../../docs-viewer/src/render/DocBlockRenderer';
import { PublishedArticle } from './PublishedArticle';

const run = <A>(effect: Effect.Effect<A, never, Scope.Scope>) => Effect.runPromise(Effect.scoped(effect));
const document: DocDocument = { schemaVersion: 1, id: 'post', title: 'Post', root: 'root', blocks: { root: { id: 'root', type: 'paragraph', props: {}, children: [] } } };

describe('PublishedArticle', () => {
  test('scene: the doc surface holds the read renderer, which reports nothing to the article', () =>
    run(Effect.gen(function* () {
      const s = yield* Scene.make(PublishedArticle, { document, bundlePath: 'post', host: {} });
      s.expect(Locator.and(Locator.tag('div'), Locator.className('docs-markdown'))).toExist();
      s.childEmit(DocBlockRenderer, { _tag: 'SelectedCanvasObject', canvasSrc: 'post/a.canvas.json', objectId: 'o' });
    })));
});

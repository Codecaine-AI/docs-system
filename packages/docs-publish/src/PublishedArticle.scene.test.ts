// A published post is the workbench doc surface around the read renderer, with
// the post's host. publish.test.ts covers the rendered HTML of whole posts.
import { describe, expect, test } from 'bun:test';
import { HtmlServer } from '@effect/ui/html';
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

describe('PublishedArticle chart', () => {
  test('static markup: a chart keeps each mark\'s native title and has no tooltip, tabindex or legend button', () =>
    run(Effect.gen(function* () {
      const chart: DocDocument = {
        schemaVersion: 1, id: 'post', title: 'Post', root: 'root',
        blocks: {
          root: { id: 'root', type: 'paragraph', props: {}, children: ['c1'] },
          c1: {
            id: 'c1', type: 'chart', children: [],
            props: {
              chartType: 'bar', title: 'Build time', summary: 'Link is slowest.',
              data: { categories: ['Compile', 'Link'], series: [{ name: 'Mac', values: [12, 30] }, { name: 'Linux', values: [9, 21] }] },
            },
          },
        },
      };
      const { html } = yield* HtmlServer.renderToHtml(PublishedArticle, { document: chart, bundlePath: 'post', host: {} }, { budget: 0 });
      const page = new DOMParser().parseFromString(html, 'text/html');
      expect(page.querySelectorAll('[data-chart-plot][data-visual-surface]')).toHaveLength(2);
      expect(page.querySelectorAll('[data-visual-surface]')).toHaveLength(2);
      const marks = Array.from(page.querySelectorAll('.docs-chart-mark'));
      // Two layouts, two series, two categories.
      expect(marks.length).toBe(8);
      expect(marks.map((mark) => mark.querySelector('title')?.textContent)).toContain('Link: Mac, 30');
      expect(marks.every((mark) => mark.querySelector('title') !== null && !mark.hasAttribute('tabindex'))).toBe(true);
      expect(page.querySelector('[data-chart-tip], [data-chart-live], [data-chart-legend] button')).toBeNull();
      expect(Array.from(page.querySelectorAll('[data-chart-legend] li')).map((item) => item.textContent)).toEqual(['Mac', 'Linux']);
    })));
});

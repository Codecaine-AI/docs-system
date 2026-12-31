import { expect, test } from 'bun:test';
import { HtmlServer } from '@effect/ui/html';
import { Effect } from 'effect';
import type { DocDocument } from '../../docs-model/src/doc-schema';
import { PublishedArticle } from './PublishedArticle';

test('a static drawing keeps its sandbox and decoded name without an inline header or inactive controls', async () => {
  const drawing = '<svg><title>A &amp; B &#x2192; &quot;&lt;img src=x&gt;&quot;</title></svg>';
  const document: DocDocument = {
    schemaVersion: 1, id: 'post', title: 'Post', root: 'root',
    blocks: {
      root: { id: 'root', type: 'paragraph', props: {}, children: ['drawing'] },
      drawing: { id: 'drawing', type: 'html', children: [], props: { html: drawing, height: 320 } },
    },
  };
  const { html } = await Effect.runPromise(Effect.scoped(
    HtmlServer.renderToHtml(PublishedArticle, { document, bundlePath: 'post', host: {} }, { budget: 0 }),
  ));
  const page = new DOMParser().parseFromString(html, 'text/html');
  const figure = page.querySelector('[data-docs-block-type="html"] > figure')!;
  const frame = figure.querySelector('iframe')!;
  expect(figure.textContent).toBe('');
  expect(figure.querySelector('button, img, script, [data-media-title], [data-media-tile]')).toBeNull();
  expect(frame.title).toBe('A & B → "<img src=x>"');
  expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
  expect(frame.getAttribute('scrolling')).toBe('auto');
  expect(frame.style.height).toBe('320px');
  expect(frame.srcdoc).toContain(drawing);
  expect(frame.srcdoc).not.toContain("script-src 'unsafe-inline'");
});

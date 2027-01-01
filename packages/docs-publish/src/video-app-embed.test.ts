import { expect, test } from 'bun:test';
import { HtmlServer } from '@effect/ui/html';
import { Effect } from 'effect';
import type { DocDocument } from '../../docs-model/src/doc-schema';
import { PublishedArticle } from './PublishedArticle';

test('published media keeps native playback, a consent link and the unavailable app name with saved video text', async () => {
  const document: DocDocument = {
    schemaVersion: 1, id: 'post', title: 'Post', root: 'root',
    blocks: {
      root: { id: 'root', type: 'paragraph', props: {}, children: ['local', 'external', 'app'] },
      local: { id: 'local', type: 'video', children: [], props: { src: './assets/videos/demo.mp4', title: 'Legacy name', caption: 'Local clip' } },
      external: { id: 'external', type: 'video', children: [], props: { url: 'https://vimeo.com/76979871', src: './assets/videos/other.mp4', caption: 'Remote clip' } },
      app: { id: 'app', type: 'app-embed', children: [], props: { app: 'graph', view: 'overview', title: 'Map' } },
    },
  };
  const { html } = await Effect.runPromise(Effect.scoped(
    HtmlServer.renderToHtml(PublishedArticle, { document, bundlePath: 'post', host: {} }, { budget: 0 }),
  ));
  const page = new DOMParser().parseFromString(html, 'text/html');
  expect(page.querySelectorAll('video')).toHaveLength(1);
  expect(page.querySelector('video[controls]')?.getAttribute('aria-label')).toBe('Legacy name');
  expect(page.querySelector('figcaption')?.textContent).toBe('Local clip');
  expect(page.querySelector('[data-video-link-card]')?.getAttribute('href')).toBe('https://vimeo.com/76979871');
  expect(page.querySelector('[data-video-link-card]')?.textContent).toContain('Remote clip');
  expect(page.querySelector('[data-app-embed-state="unavailable"]')?.textContent).toBe('App not available hereMap');
  expect(page.querySelector('iframe, [data-media-title], [data-media-tile]')).toBeNull();
  expect(page.body.textContent).not.toContain('demo.mp4');
  expect(page.body.textContent?.match(/Legacy name/g)).toHaveLength(1);
});

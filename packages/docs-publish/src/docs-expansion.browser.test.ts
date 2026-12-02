// The browser check of docs-expansion.ts in Chromium: openDiagram mounts the
// workbench canvas and sequence embeds with BrowserHost, open at once over the
// article's static preview. Only the viewer shows (the styles.css rule), it
// closes back to the preview, calls onClose and removes its element; openImage
// does the same with docs-viewer's image viewer; and each close leaves no node,
// connected listener or timer behind.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { eventually, openBrowserCheck, type BrowserCheck } from '../../docs-viewer/src/effect-ui/testing/browser-check';

// The expansion rule as styles.css ships it, and the few layout rules the viewers need without the Tailwind build.
const expansionRule = readFileSync(join(import.meta.dir, 'styles.css'), 'utf8').match(/^\[data-docs-expansion\][^\n]*$/m)?.[0] ?? '';
const css = `${expansionRule}
  .fixed { position: fixed; } .inset-\\[var\\(--docs-viewer-inset\\,0\\)\\] { inset: 0; }
  .flex { display: flex; } .flex-col { flex-direction: column; } .flex-1 { flex: 1 1 0%; } .min-h-0 { min-height: 0; }
  .relative { position: relative; } .absolute { position: absolute; } .inset-0 { inset: 0; }
  .docs-sequence-dialog { position: fixed; inset: 0; margin: 0; width: auto; height: auto; }`;
const body = `<article>
  <figure data-docs-diagram="canvas"><a id="canvas-preview" class="docs-diagram-preview" href="#canvas"><img alt="Published canvas" width="10" height="10"></a></figure>
  <figure data-docs-diagram="sequence"><a id="sequence-preview" class="docs-diagram-preview" href="#sequence"><img alt="Published sequence" width="10" height="10"></a></figure>
  <button id="image-preview" type="button" data-docs-image-expand="" data-src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" data-alt="A photo" data-title="Photo">photo</button>
</article>`;

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, '__browser__/docs-expansion.page.ts'), css, body });
}, 60_000);
afterAll(() => check?.close());

type Counts = { nodes: number; connected: number; timers: number };

test('openDiagram shows the canvas viewer over the page, closes back to the preview and leaves nothing', async () => {
  const { page, call } = check;
  // A first open loads the canvas island: React DOM and canvas add their page-long listeners once.
  await call('openCanvas');
  const dialog = page.getByRole('dialog', { name: 'Published canvas canvas viewer' });
  await eventually(() => dialog.locator('[data-canvas-viewer-interactive="true"]').count(), (count) => count === 1, 10_000);
  await dialog.getByRole('button', { name: 'Close canvas viewer' }).click();
  await eventually(() => call<number>('holders'), (count) => count === 0);
  await call('reset');
  const base = await eventually(() => call<Counts>('counts'), (counts) => counts.timers === 0);

  await call('openCanvas');
  await eventually(() => dialog.locator('[data-canvas-viewer-interactive="true"]').count(), (count) => count === 1, 10_000);
  expect(await call('shownInHolder')).toEqual(['viewer']);
  expect(await dialog.isVisible()).toBe(true);
  expect(await call('bodyOverflow')).toBe('hidden');
  await page.keyboard.press('Escape');
  await eventually(() => call<number>('holders'), (count) => count === 0);
  expect(await call('closed')).toEqual(['canvas']);
  expect(await call('activeId')).toBe('canvas-preview');
  expect(await call('bodyOverflow')).toBe('');
  expect(await eventually(() => call<Counts>('counts'), (counts) => counts.timers === base.timers)).toEqual(base);
  expect(check.errors).toEqual([]);
}, 60_000);

test('openDiagram shows the sequence viewer, closes back to the preview and leaves nothing', async () => {
  const { page, call } = check;
  await call('reset');
  const base = await call<Counts>('counts');
  await call('openSequence');
  const dialog = page.getByRole('dialog', { name: 'Published sequence sequence viewer' });
  await eventually(() => dialog.locator('svg.sequence-diagram').count(), (count) => count === 1, 10_000);
  expect(await call('shownInHolder')).toEqual(['viewer']);
  expect(await dialog.isVisible()).toBe(true);
  await dialog.getByRole('button', { name: 'Close sequence viewer' }).click();
  await eventually(() => call<number>('holders'), (count) => count === 0);
  expect(await call('closed')).toEqual(['sequence']);
  expect(await call('activeId')).toBe('sequence-preview');
  expect(await eventually(() => call<Counts>('counts'), (counts) => counts.timers === base.timers)).toEqual(base);
  expect(check.errors).toEqual([]);
}, 60_000);

test('openImage shows the image viewer for the published button and removes it on close', async () => {
  const { page, call } = check;
  const base = await call<Counts>('counts');
  await call('openImage');
  const dialog = page.getByRole('dialog');
  await eventually(() => dialog.count(), (count) => count === 1, 10_000);
  await page.keyboard.press('Escape');
  await eventually(() => call<number>('holders') as Promise<number>, (count) => count === 0);
  await eventually(() => page.getByRole('dialog').count(), (count) => count === 0);
  expect(await call('activeId')).toBe('image-preview');
  expect(await eventually(() => call<Counts>('counts'), (counts) => counts.timers === base.timers)).toEqual(base);
  expect(check.errors).toEqual([]);
}, 60_000);

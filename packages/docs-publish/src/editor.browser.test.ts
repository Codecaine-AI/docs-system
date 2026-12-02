// The browser check of editor.ts in Chromium: mountDraftEditor mounts the
// Effect UI draft editor with BrowserHost over a stubbed Docs `/api`. Typing
// reaches the editor and flush() saves it; a reference chip opens the side
// peek beside the editor or in the host's element; and destroy() leaves no
// node, connected listener or timer behind.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { join } from 'node:path';
import { eventually, hasCount, openBrowserCheck, type BrowserCheck } from '../../docs-viewer/src/effect-ui/testing/browser-check';

const css = `.ProseMirror { min-height: 80px; outline: none; } [data-doc-peek-panel] { width: 320px; }`;
const body = '<div id="root"></div><div id="slot"></div>';

let check: BrowserCheck;
beforeAll(async () => {
  check = await openBrowserCheck({ page: join(import.meta.dir, '__browser__/editor.page.ts'), css, body });
}, 60_000);
afterAll(() => check?.close());

type Counts = { nodes: number; connected: number; timers: number };

test('typing reaches the editor, flush() saves it, and destroy() leaves nothing', async () => {
  const { page, call } = check;
  // A first cycle: tiptap and the runtime set up what lives as long as the page.
  await call('mount');
  await hasCount(page.locator('#root .docs-markdown .ProseMirror'), 1);
  await call('destroy');
  const base = await eventually(() => call<Counts>('counts'), (counts) => counts.timers === 0);

  await call('mount');
  const editor = page.locator('#root .ProseMirror');
  await hasCount(editor, 1);
  expect(await page.locator('#root').getAttribute('class')).toBe('docs-draft-editor');
  await page.getByText('Main doc').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' typed');
  await eventually(() => call<string | null>('text'), (text) => (text ?? '').includes('typed'));
  await eventually(() => call<Array<string>>('statuses'), (statuses) => statuses.includes('dirty'));
  const saves = await call<number>('saves');
  await call('flush');
  expect(await call<number>('saves')).toBe(saves + 1);
  expect((await call<Array<string>>('statuses')).at(-1)).toBe('saved');

  await call('destroy');
  expect(await page.locator('#root').getAttribute('class')).toBe('');
  expect(await eventually(() => call<Counts>('counts'), (counts) => counts.timers === base.timers)).toEqual(base);
  expect(check.errors).toEqual([]);
}, 60_000);

test('a reference chip opens the side peek beside the editor, and Open in full navigates', async () => {
  const { page, call } = check;
  await call('mount', { peek: true });
  await page.locator('#root [data-doc-reference][data-ref-kind="doc"]').click();
  const panel = page.locator('#root aside[aria-label="Doc preview"][data-doc-peek-panel]');
  await eventually(() => panel.textContent(), (text) => (text ?? '').includes('Hello from the target'));
  await panel.getByRole('button', { name: 'Open in full' }).click();
  await eventually(() => call<Array<string>>('navigations'), (paths) => paths.join() === 'guides/target');
  await hasCount(panel, 0);
  await call('destroy');
  expect(check.errors).toEqual([]);
}, 60_000);

test('with peekContainer the panel opens in the host element and goes with the editor', async () => {
  const { page, call } = check;
  const base = await call<Counts>('counts');
  await call('mount', { peek: true, slot: true });
  await page.locator('#root [data-doc-reference][data-ref-kind="doc"]').click();
  const panel = page.locator('#slot .docs-draft-editor aside[aria-label="Doc preview"][data-doc-peek-panel="" ]');
  await eventually(() => panel.textContent(), (text) => (text ?? '').includes('Hello from the target'));
  expect(await page.locator('#root aside').count()).toBe(0);
  await page.keyboard.press('Escape');
  await hasCount(panel, 0);
  await call('destroy');
  expect(await page.locator('#slot > *').count()).toBe(0);
  expect(await eventually(() => call<Counts>('counts'), (counts) => counts.timers === base.timers)).toEqual(base);
  expect(check.errors).toEqual([]);
}, 60_000);

// The browser check of editor.ts in Chromium: mountDraftEditor mounts the
// Effect UI draft editor with BrowserHost over a stubbed Docs `/api`. Typing
// reaches the editor and flush() saves it; a reference chip opens the side
// peek beside the editor or in the host's element; and destroy() leaves no
// node, connected listener or timer behind.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { DocDocument } from '../../docs-model/src/doc-schema';
import { recordDocVersion } from '../../docs-server/src/doc-history';
import { createDocsRoutes } from '../../docs-server/src/routes';
import { createDocsStore } from '../../docs-server/src/store';
import { eventually, hasCount, hasText, openBrowserCheck, type BrowserCheck } from '../../docs-viewer/src/effect-ui/testing/browser-check';

const css = `.ProseMirror { min-height: 80px; outline: none; } [data-doc-peek-panel] { width: 320px; } [data-doc-list-marker] { display: inline-block; width: 16px; height: 16px; }`;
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

test('a non-editable editor keeps its ids but takes no typing, task toggle or added row, and setEditable(true) edits again', async () => {
  const { page, call } = check;
  await call('mount', { path: 'controls', editable: false });
  const editor = page.locator('#root .ProseMirror');
  await hasCount(editor, 1);
  const checkbox = page.locator('#root [role="checkbox"]');
  const addRow = page.locator('#root').getByRole('button', { name: 'Add row' });
  const bodyRows = page.locator('#root [data-structured-table-surface] tbody tr');
  await hasCount(bodyRows, 1);
  expect(await call<Array<string>>('placeIds')).toEqual(['doc:controls', 'block:p1', 'block:t1', 'block:tbl']);
  const saves = await call<number>('saves');

  await page.getByText('Controls doc').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' typed');
  await checkbox.click();
  expect(await addRow.count()).toBe(0);
  await call('flush');
  expect(await call<string | null>('text')).not.toContain('typed');
  expect(await checkbox.getAttribute('aria-checked')).toBe('false');
  expect(await call<number>('saves')).toBe(saves);
  expect(await call<Array<string>>('statuses')).not.toContain('dirty');

  await call('setEditable', true);
  await checkbox.click();
  await eventually(() => checkbox.getAttribute('aria-checked'), (checked) => checked === 'true');
  await addRow.click();
  await hasCount(bodyRows, 2);
  await page.getByText('Controls doc').click();
  await page.keyboard.press('End');
  await page.keyboard.type(' typed');
  await eventually(() => call<string | null>('text'), (text) => (text ?? '').includes('typed'));
  await call('flush');
  expect(await call<number>('saves')).toBeGreaterThan(saves);
  await call('destroy');
  expect(check.errors).toEqual([]);
});

test('reload after a history restore leaves a second tab’s draft alone and the first tab can still edit and save', async () => {
  const { page, call } = check;
  const browser = page.context().browser();
  if (!browser) throw new Error('Missing browser for the second editor');
  const peer = await browser.newPage();
  const docsRoot = await mkdtemp(join(tmpdir(), 'docs-publish-reload-'));
  const path = 'proof';
  const api = '/shared-docs/api';
  const routes = '**' + api + '/**';
  const contents = (body: string) => JSON.stringify({
    schemaVersion: 1,
    id: path,
    title: 'Proof',
    root: 'root',
    blocks: {
      root: { id: 'root', type: 'paragraph', props: {}, children: ['p1'] },
      p1: { id: 'p1', type: 'paragraph', props: {}, text: [{ insert: body }], children: [] },
    },
  } satisfies DocDocument);
  const store = createDocsStore(docsRoot);
  const app = createDocsRoutes(store);
  const readBundle = () => app.handle(new Request('http://localhost/api/bundle?path=proof'));
  const writes: string[] = [];
  const relay: Parameters<BrowserCheck['page']['route']>[1] = async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    url.pathname = url.pathname.replace('/shared-docs', '');
    const method = request.method();
    const body = request.postData();
    const response = await app.handle(new Request(url, {
      method,
      ...(body !== null ? { body, headers: { 'content-type': 'application/json' } } : {}),
    }));
    await route.fulfill({ status: response.status, contentType: 'application/json', body: await response.text() });
  };
  await page.route(routes, (route) => {
    const request = route.request();
    if (request.method() === 'POST') writes.push(new URL(request.url()).pathname.slice(api.length));
    return relay(route, request);
  });
  await peer.route(routes, relay);

  try {
    await mkdir(join(docsRoot, path));
    const oldVersion = await recordDocVersion(docsRoot, path, contents('Earlier wording'), { writer: 'seed' });
    await writeFile(join(docsRoot, path, 'doc.json'), contents('Current wording'));
    await call('mount', { api });
    await peer.goto(page.url());
    await peer.waitForFunction(() => '__t' in globalThis);
    await peer.evaluate((api) => {
      const editor: { mount(options: { api: string }): Promise<void> } = Reflect.get(globalThis, '__t');
      return editor.mount({ api });
    }, api);
    const editor = page.locator('.ProseMirror');
    const peerEditor = peer.locator('.ProseMirror');
    await hasText(editor, 'Current wording');
    await hasText(peerEditor, 'Current wording');

    const { doc_hash } = await (await readBundle()).json();
    const restored = await app.handle(new Request('http://localhost/api/history/restore', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path, hash: oldVersion.hash, expected_hash: doc_hash }),
    }));
    expect(restored.status).toBe(200);

    // The second tab starts editing after the restore commits, before the first tab reloads.
    const acquired = peer.waitForResponse((response) => response.url().endsWith('/draft-lock/acquire'));
    await peerEditor.press('End');
    await peer.keyboard.insertText(' with a draft');
    expect((await acquired).status()).toBe(200);
    const lock = store.locks.checkForMutation({ path, kind: 'doc' });
    expect(lock.blocked).toBe(true);

    await call('reload');
    await hasText(editor, 'Earlier wording');
    await call('flush');
    expect(writes).toEqual([]);
    expect(await call('statuses')).not.toContain('dirty');
    expect(await peerEditor.textContent()).toBe('Current wording with a draft');
    expect(store.locks.checkForMutation({ path, kind: 'doc' })).toEqual(lock);

    await peer.evaluate(() => {
      const editor: { destroy(): Promise<void> } = Reflect.get(globalThis, '__t');
      return editor.destroy();
    });
    await editor.press('End');
    await page.keyboard.insertText(' edited');
    await call('flush');
    expect(writes).toEqual(['/draft-lock/acquire', '/ops', '/draft-lock/release']);
    expect(await (await readBundle()).json()).toMatchObject({
      doc: { blocks: { p1: { text: [{ insert: 'Earlier wording edited' }] } } },
    });
  } finally {
    await peer.context().close();
    await call('destroy');
    await page.unroute(routes);
    await rm(docsRoot, { recursive: true, force: true });
  }
});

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

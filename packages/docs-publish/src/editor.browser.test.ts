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
  await call('watchEditable');
  await call('mount', { path: 'controls', editable: false });
  const editor = page.locator('#root .ProseMirror');
  await hasCount(editor, 1);
  // Mounted locked, the editor was never editable on the way.
  expect(await call<Array<string>>('editableSeen')).toEqual(['false']);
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

// Opens the lock doc with its caret at the end of "Lock doc".
const openLockDoc = async () => {
  const { page, call } = check;
  await call('mount', { path: 'lock' });
  await page.getByText('Lock doc').click();
  await page.keyboard.press('End');
};

// What the user can see or cause in the lock doc: its text, its saves and its dirty reports.
const lockDocState = async () => ({
  text: await check.call<string | null>('text'),
  links: await check.call<number>('links'),
  videos: await check.call<number>('videos'),
  saves: await check.call<number>('saves'),
  dirtyReports: (await check.call<Array<string>>('statuses')).filter((status) => status === 'dirty').length,
});

test.each([
  {
    menu: 'slash',
    popover: '[data-doc-slash-menu="true"]',
    open: () => check.page.keyboard.type(' /'),
    target: '[data-doc-slash-menu-row="Heading 1"]',
    act: 'mousedown',
  },
  {
    menu: 'link',
    popover: '[data-doc-link-editor="true"]',
    open: async () => {
      await check.page.getByText('Lock doc').dblclick();
      await check.page.keyboard.press('Control+k');
      await check.page.locator('[data-doc-link-input="true"]').fill('https://example.com/');
    },
    target: '[data-doc-link-input="true"]',
    act: 'Enter',
  },
  {
    menu: 'reference',
    popover: '[data-doc-reference-picker="true"]',
    open: () => check.page.keyboard.type(' @'),
    target: '[data-doc-reference-picker="true"] button',
    act: 'mousedown',
  },
])('a $menu menu opened before the lock closes with it, and a choice made as it lands changes nothing', async ({ popover, open, target, act }) => {
  const { page, call } = check;
  await openLockDoc();
  await open();
  await hasCount(page.locator(target), 1);
  await call('flush');
  const before = await lockDocState();

  expect(await call<boolean>('lockThen', target, act)).toBe(true);
  await hasCount(page.locator(popover), 0);
  await call('flush');
  expect(await lockDocState()).toEqual(before);

  await call('setEditable', true);
  await call('flush');
  expect(await page.locator(popover).count()).toBe(0);
  expect(await lockDocState()).toEqual(before);
  await call('destroy');
  expect(check.errors).toEqual([]);
});

test('Use my draft does nothing while locked, and replaces the page with the draft once editing is back on', async () => {
  const { page, call } = check;
  await openLockDoc();
  await call('serverWrite', 'lock', 'Agent version');
  await call('rejectNextSave');
  await page.keyboard.type(' my draft');
  await page.getByRole('button', { name: 'Reload doc' }).click();
  const useDraft = page.getByRole('button', { name: 'Use my draft' });
  await hasCount(useDraft, 1);
  await hasText(page.locator('#root .ProseMirror'), 'Agent version');
  const before = await lockDocState();

  await call('setEditable', false);
  await useDraft.click({ force: true });
  await call('flush');
  expect(await lockDocState()).toEqual(before);
  expect(await useDraft.count()).toBe(1);

  await call('setEditable', true);
  await useDraft.click();
  await hasText(page.locator('#root .ProseMirror'), 'Lock doc my draft');
  await call('flush');
  expect(await call<number>('saves')).toBe(before.saves + 1);
  await call('destroy');
  expect(check.errors).toEqual([]);
});

test('a video dropped before the lock inserts nothing when its upload finishes after it', async () => {
  const { call } = check;
  await openLockDoc();
  const uploads = await call<number>('uploads');
  expect(await call<boolean>('dropVideo')).toBe(true);
  await eventually(() => call<number>('uploads'), (count) => count === uploads + 1);
  const before = await lockDocState();

  await call('setEditable', false);
  await call('finishUpload');
  await call('flush');
  expect(await lockDocState()).toEqual(before);

  await call('setEditable', true);
  await call('flush');
  expect(await lockDocState()).toEqual(before);
  await call('destroy');
  expect(check.errors).toEqual([]);
});

test('the lock cancels a composition in progress: its provisional text leaves the doc and is never saved', async () => {
  const { page, call } = check;
  await openLockDoc();
  const before = await lockDocState();
  const ime = await page.context().newCDPSession(page);
  try {
    await ime.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 });
    await eventually(() => call<string | null>('text'), (text) => text === 'Lock docにほ');
    // The provisional text is in the editor's doc, not only on screen.
    await eventually(() => call<Array<string>>('statuses'), (statuses) => statuses.includes('dirty'));

    await call('setEditable', false);
    await ime.send('Input.insertText', { text: '日本' });
    await call('flush');
    expect(await lockDocState()).toEqual({ ...before, dirtyReports: before.dirtyReports + 1 });

    await call('setEditable', true);
    await page.getByText('Lock doc').click();
    await page.keyboard.press('End');
    await ime.send('Input.imeSetComposition', { text: 'にほ', selectionStart: 2, selectionEnd: 2 });
    await ime.send('Input.insertText', { text: '日本' });
    await eventually(() => call<string | null>('text'), (text) => text === 'Lock doc日本');
    await call('flush');
    expect(await call<number>('saves')).toBe(before.saves + 1);
  } finally {
    await ime.detach();
  }
  await call('destroy');
  expect(check.errors).toEqual([]);
});

test('the lock saves what was typed before it, and a server write still reloads into the locked doc', async () => {
  const { page, call } = check;
  await openLockDoc();
  const saves = await call<number>('saves');
  await page.keyboard.type(' typed first');
  await eventually(() => call<string | null>('text'), (text) => text === 'Lock doc typed first');

  await call('setEditable', false);
  expect(await call<number>('saves')).toBe(saves + 1);
  await call('flush');
  expect((await call<Array<string>>('statuses')).at(-1)).toBe('saved');

  await call('serverWrite', 'lock', 'Agent wrote this');
  await call('reload');
  await hasText(page.locator('#root .ProseMirror'), 'Agent wrote this');
  expect(await call<string | null>('editable')).toBe('false');
  expect(await call<number>('saves')).toBe(saves + 1);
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

// The page of editor.browser.test.ts: mountDraftEditor over a stubbed Docs
// `/api`, mounted and destroyed on demand, with the probes the test reads.
import { listenerCounts, timerCount } from '../../../docs-viewer/src/effect-ui/testing/probes';
import { mountDraftEditor, type DraftEditorHandle, type DraftEditorStatus } from '../editor';

const reference = { kind: 'doc', path: 'guides/target', label: 'Target' };
const doc = (id: string, body: string, ref?: typeof reference) => ({
  schemaVersion: 1,
  id,
  title: id,
  root: 'root',
  blocks: {
    root: { id: 'root', type: 'paragraph', props: {}, children: ['p1'] },
    p1: {
      id: 'p1',
      type: 'paragraph',
      props: {},
      text: ref ? [{ insert: body }, { insert: ' ' }, { insert: ref.label, attributes: { reference: ref } }] : [{ insert: body }],
      children: [],
    },
  },
});
// A doc with the controls that change it without typing: a task checkbox and a table's Add row.
const controls = {
  schemaVersion: 1,
  id: 'controls',
  title: 'controls',
  root: 'root',
  blocks: {
    root: { id: 'root', type: 'paragraph', props: {}, children: ['p1', 't1', 'tbl'] },
    p1: { id: 'p1', type: 'paragraph', props: {}, text: [{ insert: 'Controls doc' }], children: [] },
    t1: { id: 't1', type: 'list-item', props: { checked: false }, text: [{ insert: 'Open task' }], children: [] },
    tbl: { id: 'tbl', type: 'structured-table', props: { columns: ['Name', 'Role'], rows: [['a', 'b']] }, children: [] },
  },
};
const seedBundles = (): Record<string, unknown> => ({
  proof: doc('proof', 'Main doc', reference),
  'guides/target': doc('target', 'Hello from the target'),
  controls,
  lock: doc('lock', 'Lock doc'),
});
// What the stubbed server holds. Each mount starts it over, so no test sees another's writes.
let bundles = seedBundles();
// The hash of each bundle: a save or a server write moves it.
let hashes: Record<string, string> = {};
let serverWrites = 0;
let rejectSave = false;
let uploads = 0;
let finishUpload: (() => void) | null = null;
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const saved: Array<unknown> = [];
const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (!String(input).startsWith('/api/')) return realFetch(input, init);
  const [route = '', query = ''] = String(input).replace(/^\/api\//, '').split('?');
  if (route === 'bundle') {
    const path = new URLSearchParams(query).get('path') ?? '';
    const found = bundles[path];
    return found ? json({ doc: found, doc_hash: hashes[path] ?? 'h1' }) : json({ detail: 'not found' }, 404);
  }
  if (route === 'ops') {
    const body = JSON.parse(String(init?.body));
    if (rejectSave) {
      rejectSave = false;
      return json({ detail: 'stale' }, 409);
    }
    saved.push(body.ops);
    hashes[body.path] = `h${saved.length + 1}`;
    return json({ doc: bundles[body.path] ?? bundles.proof, hash: hashes[body.path], patch_id: 'p' });
  }
  if (route === 'tree') return json({ tree: [{ kind: 'bundle', path: 'guides/target', name: 'Target' }] });
  if (route === 'assets/video') {
    uploads += 1;
    await new Promise<void>((resolve) => { finishUpload = resolve; });
    return json({ src: 'assets/clip.mp4' });
  }
  if (route.startsWith('draft-lock/')) return json({ ok: true, lock: { sessionId: 's', acquiredAt: '', expiresAt: '' } });
  return json({ detail: 'not found' }, 404);
}) as typeof fetch;

const container = document.getElementById('root')!;
const slot = document.getElementById('slot')!;
let handle: DraftEditorHandle | null = null;
const editableSeen = new Set<string>();
let editableWatch: MutationObserver | null = null;
let statuses: Array<DraftEditorStatus> = [];
let navigations: Array<string> = [];

const api = {
  mount: async (options: { api?: string; path?: string; peek?: boolean; slot?: boolean; editable?: boolean } = {}) => {
    // A test that failed left its editor mounted: it goes first.
    await handle?.destroy();
    bundles = seedBundles();
    hashes = {};
    rejectSave = false;
    statuses = [];
    navigations = [];
    handle = await mountDraftEditor(container, {
      api: options.api ?? '/api',
      path: options.path ?? 'proof',
      onStatus: (status) => void statuses.push(status),
      onNavigate: (ref) => void navigations.push(ref.path),
      ...(options.peek ? { peek: true } : {}),
      ...(options.slot ? { peekContainer: slot } : {}),
      ...(options.editable === undefined ? {} : { editable: options.editable }),
    });
  },
  setEditable: (editable: boolean) => handle?.setEditable(editable),
  reload: () => handle?.reload(),
  flush: () => handle?.flush(),
  destroy: async () => {
    await handle?.destroy();
    handle = null;
  },
  /** Locks, then acts on a menu that is still on screen, in the same task: before the menu can redraw. */
  lockThen: (selector: string, act: 'mousedown' | 'Enter') => {
    handle?.setEditable(false);
    const target = document.querySelector(selector);
    const event = act === 'Enter'
      ? new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      : new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    return target?.dispatchEvent(event) !== undefined;
  },
  /** Another writer, such as an agent, replaces the doc on the server. */
  serverWrite: (path: string, body: string) => {
    bundles[path] = doc(path, body);
    hashes[path] = `server-${++serverWrites}`;
  },
  rejectNextSave: () => void (rejectSave = true),
  /** Drops one video file on the editor's first block. Its upload waits for `finishUpload`. */
  dropVideo: () => {
    const block = container.querySelector('.ProseMirror p');
    if (!block) return false;
    const box = block.getBoundingClientRect();
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(['clip'], 'clip.mp4', { type: 'video/mp4' }));
    block.dispatchEvent(new DragEvent('drop', {
      dataTransfer, bubbles: true, cancelable: true, clientX: box.left + 4, clientY: box.top + box.height / 2,
    }));
    return true;
  },
  uploads: () => uploads,
  finishUpload: () => finishUpload?.(),
  videos: () => container.querySelectorAll('[data-doc-node="docVideo"]').length,
  links: () => container.querySelectorAll('.ProseMirror a[href]').length,
  editable: () => container.querySelector('.ProseMirror')?.getAttribute('contenteditable') ?? null,
  /** Starts recording every `contenteditable` value the editor's element has, from before it mounts. */
  watchEditable: () => {
    editableSeen.clear();
    editableWatch?.disconnect();
    editableWatch = new MutationObserver((records) => {
      for (const { target, oldValue } of records) {
        if (oldValue !== null && target instanceof Element && target.matches('.ProseMirror')) editableSeen.add(oldValue);
      }
      for (const editor of container.querySelectorAll('.ProseMirror')) editableSeen.add(editor.getAttribute('contenteditable') ?? '');
    });
    editableWatch.observe(container, {
      subtree: true, childList: true, attributes: true, attributeFilter: ['contenteditable'], attributeOldValue: true,
    });
  },
  editableSeen: () => [...editableSeen],
  saves: () => saved.length,
  statuses: () => [...statuses],
  navigations: () => [...navigations],
  text: () => container.querySelector('.ProseMirror')?.textContent ?? null,
  placeIds: () => [...container.querySelectorAll('[id^="doc:"], [id^="block:"]')].map(element => element.id),
  counts: () => ({ nodes: document.getElementsByTagName('*').length, connected: listenerCounts().connected, timers: timerCount() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;

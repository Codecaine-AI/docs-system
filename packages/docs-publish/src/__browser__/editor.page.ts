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
const bundles: Record<string, unknown> = {
  proof: doc('proof', 'Main doc', reference),
  'guides/target': doc('target', 'Hello from the target'),
  controls,
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const saved: Array<unknown> = [];
const realFetch = window.fetch.bind(window);
window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  if (!String(input).startsWith('/api/')) return realFetch(input, init);
  const [route = '', query = ''] = String(input).replace(/^\/api\//, '').split('?');
  if (route === 'bundle') {
    const found = bundles[new URLSearchParams(query).get('path') ?? ''];
    return found ? json({ doc: found, doc_hash: 'h1' }) : json({ detail: 'not found' }, 404);
  }
  if (route === 'ops') {
    const body = JSON.parse(String(init?.body));
    saved.push(body.ops);
    return json({ doc: bundles[body.path] ?? bundles.proof, hash: `h${saved.length + 1}`, patch_id: 'p' });
  }
  if (route.startsWith('draft-lock/')) return json({ ok: true, lock: { sessionId: 's', acquiredAt: '', expiresAt: '' } });
  return json({ detail: 'not found' }, 404);
}) as typeof fetch;

const container = document.getElementById('root')!;
const slot = document.getElementById('slot')!;
let handle: DraftEditorHandle | null = null;
let statuses: Array<DraftEditorStatus> = [];
let navigations: Array<string> = [];

const api = {
  mount: async (options: { api?: string; path?: string; peek?: boolean; slot?: boolean; editable?: boolean } = {}) => {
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
  saves: () => saved.length,
  statuses: () => [...statuses],
  navigations: () => [...navigations],
  text: () => container.querySelector('.ProseMirror')?.textContent ?? null,
  placeIds: () => [...container.querySelectorAll('[id^="doc:"], [id^="block:"]')].map(element => element.id),
  counts: () => ({ nodes: document.getElementsByTagName('*').length, connected: listenerCounts().connected, timers: timerCount() }),
};
(globalThis as unknown as { __t: typeof api }).__t = api;

import { expect, test } from 'bun:test';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createActivator, sameWorkspaces, workspaceSnapshot, workspacePath, type ActivationGuards } from '../background/activation';

type Rt = { name: string };
const idle = { tasks: 0, drafts: 0 };

/** A supervisor stand-in: mutable state read through getters, a scripted /health sequence, and a rediscovery hook. */
function harness(options: {
  health: unknown[];
  candidateHealth?: unknown;
  workspaces?: string[];
  onHealth?: (call: number) => void;
  onDiscover?: (workspace: string) => void | Promise<void>;
  discovery?: (workspace: string) => unknown;
  filesystem?: boolean;
  exists?: (path: string) => boolean;
}) {
  const state = { active: { name: 'active' } as Rt | undefined, candidate: { name: 'candidate' } as Rt | undefined, activeRequests: 0, requestRevision: 0, registryRevision: 0, closing: false };
  const calls: string[] = [];
  const logs: string[] = [];
  const swaps: Rt[] = [];
  let reads = 0;
  const activator = createActivator<Rt>({
    fetchRuntime: async (runtime, path, body: any) => {
      if (path === '/health') {
        calls.push(`health:${runtime.name}`);
        if (runtime.name === 'candidate') return options.candidateHealth ?? idle;
        reads++;
        options.onHealth?.(reads);
        return reads <= options.health.length ? options.health[reads - 1] : idle;
      }
      calls.push(`discover:${runtime.name}:${body.workspace}`);
      await options.onDiscover?.(body.workspace);
      return options.discovery ? options.discovery(body.workspace) : { structuredContent: { ok: true, scope: { workspace: body.workspace } } };
    },
    workspaces: () => options.workspaces ?? ['/ws/a'],
    swap: async next => { swaps.push(next); state.active = next; state.candidate = undefined; },
    log: message => logs.push(message),
    resolveWorkspace: options.filesystem ? workspacePath : async path => options.exists?.(path) === false ? undefined : path,
  });
  const guards: ActivationGuards<Rt> = {
    candidate: () => state.candidate,
    active: () => state.active,
    activeRequests: () => state.activeRequests,
    requestRevision: () => state.requestRevision,
    registryRevision: () => state.registryRevision,
    closing: () => state.closing,
  };
  return { state, calls, logs, swaps, activate: () => activator.activate(guards), activator };
}

test('a closed gate costs one /health fetch and never rediscovers', async () => {
  const h = harness({ health: [{ tasks: 2, drafts: 0 }] });
  expect(await h.activate()).toEqual({ status: 'waiting', tasks: 2, drafts: 0 });
  expect(h.calls).toEqual(['health:active']);
  expect(h.swaps).toEqual([]);
});

test('an open gate rediscovers on the candidate, re-checks /health, then swaps', async () => {
  const h = harness({ health: [{ tasks: 0, drafts: 0 }, { tasks: 0, drafts: 0 }], workspaces: ['/ws/a', '/ws/b'] });
  expect(await h.activate()).toEqual({ status: 'activated' });
  expect(h.calls).toEqual(['health:active', 'discover:candidate:/ws/a', 'discover:candidate:/ws/b', 'health:candidate', 'health:active']);
  expect(h.swaps.map(r => r.name)).toEqual(['candidate']);
});

test('a draft that appears during rediscovery refuses the swap and leaves the candidate waiting', async () => {
  const h = harness({ health: [{ tasks: 0, drafts: 0 }, { tasks: 0, drafts: 1 }] });
  expect(await h.activate()).toEqual({ status: 'waiting', tasks: 0, drafts: 1 });
  expect(h.swaps).toEqual([]);
  expect(h.state.candidate?.name).toBe('candidate');
  expect(h.state.active?.name).toBe('active');
});

test.each([
  ['a request revision change during rediscovery aborts the swap', async () => {
    const h = harness({ health: [], onDiscover: () => { h.state.requestRevision++; } });
    expect(await h.activate()).toEqual({ status: 'aborted' });
    expect(h.swaps).toEqual([]);
  }],
  ['a registry revision change during rediscovery aborts the swap', async () => {
    const h = harness({ health: [], onDiscover: () => { h.state.registryRevision++; } });
    expect(await h.activate()).toEqual({ status: 'aborted' });
    expect(h.swaps).toEqual([]);
  }],
  ['a new candidate during rediscovery aborts the swap', async () => {
    const h = harness({ health: [], onDiscover: () => { h.state.candidate = { name: 'newer' }; } });
    expect(await h.activate()).toEqual({ status: 'aborted' });
    expect(h.swaps).toEqual([]);
    expect(h.state.candidate?.name).toBe('newer');
  }],
])("%s", (_title: string, run: () => void | Promise<void>) => run());

test('entry guards skip without any fetch', async () => {
  const h = harness({ health: [] });
  h.state.activeRequests = 1;
  expect(await h.activate()).toEqual({ status: 'skipped' });
  h.state.activeRequests = 0; h.state.closing = true;
  expect(await h.activate()).toEqual({ status: 'skipped' });
  h.state.closing = false; h.state.candidate = undefined;
  expect(await h.activate()).toEqual({ status: 'skipped' });
  expect(h.calls).toEqual([]);
});

test('a second activation while one runs is skipped', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const h = harness({ health: [], onDiscover: () => gate });
  const first = h.activate();
  await Bun.sleep(0);
  expect(h.activator.activating).toBe(true);
  expect(await h.activate()).toEqual({ status: 'skipped' });
  release();
  expect(await first).toEqual({ status: 'activated' });
  expect(h.activator.activating).toBe(false);
});

test('missing or invalid counts at any gate leave the old runtime serving', async () => {
  for (const options of [
    { health: [null] }, { health: [{}] }, { health: [idle, { tasks: 0 }] },
    { health: [idle, { tasks: false, drafts: 0 }] }, { health: [], candidateHealth: { drafts: 0 } },
  ]) {
    const h = harness(options);
    await expect(h.activate()).rejects.toThrow('invalid runtime authoring counts');
    expect(h.swaps).toEqual([]);
    expect(h.state.active?.name).toBe('active');
    expect(h.activator.activating).toBe(false);
  }
});

test('a failed health fetch leaves the candidate available for retry', async () => {
  const h = harness({ health: [], onHealth: call => { if (call === 2) throw new Error('health unavailable'); } });
  await expect(h.activate()).rejects.toThrow('health unavailable');
  expect(h.swaps).toEqual([]);
  expect(h.state.active?.name).toBe('active');
  expect(await h.activate()).toEqual({ status: 'activated' });
});

test('a failed, incomplete or unrelated discovery cannot replace the active runtime', async () => {
  for (const result of [
    null, {}, { isError: true }, { structuredContent: { ok: false } }, { structuredContent: { ok: true } },
    { structuredContent: { ok: true, scope: { workspace: '/ws/other' } } },
    { isError: true, structuredContent: { ok: true, scope: { workspace: '/ws/a' } } },
  ]) {
    const h = harness({ health: [], discovery: () => result });
    await expect(h.activate()).rejects.toThrow('could not rediscover');
    expect(h.swaps).toEqual([]);
    expect(h.activator.activating).toBe(false);
  }
});

test('a change during either active health fetch invalidates the whole attempt', async () => {
  for (const when of [1, 2]) {
    for (const change of ['request', 'registry', 'active', 'candidate', 'closing', 'busy']) {
      const h = harness({ health: [], onHealth: call => {
        if (call !== when) return;
        if (change === 'request') h.state.requestRevision++;
        if (change === 'registry') h.state.registryRevision++;
        if (change === 'active') h.state.active = undefined;
        if (change === 'candidate') h.state.candidate = { name: 'newer' };
        if (change === 'closing') h.state.closing = true;
        if (change === 'busy') h.state.activeRequests++;
      } });
      expect([when, change, await h.activate()]).toEqual([when, change, { status: 'aborted' }]);
      expect(h.swaps).toEqual([]);
    }
  }
});

test('an unavailable active runtime cannot be treated as an idle runtime', async () => {
  const h = harness({ health: [] });
  h.state.active = undefined;
  expect(await h.activate()).toEqual({ status: 'skipped' });
  expect(h.calls).toEqual([]);
  expect(h.swaps).toEqual([]);
});

test('a workspace lost after discovery blocks the swap', async () => {
  let present = true;
  const h = harness({ health: [], exists: () => present, onHealth: call => { if (call === 2) present = false; } });
  expect(await h.activate()).toEqual({ status: 'aborted' });
  expect(h.swaps).toEqual([]);
});

test('an unavailable workspace is logged once across attempts, and once when it returns', async () => {
  let present = false;
  const h = harness({ health: [], workspaces: ['/ws/gone'], exists: () => present });
  expect(await h.activate()).toEqual({ status: 'aborted' });
  expect(await h.activate()).toEqual({ status: 'aborted' });
  expect(h.calls).toEqual([]);
  expect(h.swaps).toEqual([]);
  expect(h.state.active?.name).toBe('active');
  present = true;
  expect(await h.activate()).toEqual({ status: 'activated' });
  expect(h.logs).toEqual(['[docs] Registered workspace unavailable: /ws/gone', '[docs] Registered workspace available again: /ws/gone']);
});

test('a manifest change made while the candidate waits is in the candidate discovery at activation', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'docs-activation-'));
  try {
    const manifest = join(workspace, 'codecaine.docs.json');
    await writeFile(manifest, JSON.stringify({ exclude: [] }));
    const seen: unknown[] = [];
    const h = harness({ health: [{ tasks: 1, drafts: 0 }, { tasks: 0, drafts: 0 }, { tasks: 0, drafts: 0 }], workspaces: [workspace], onDiscover: async ws => { seen.push(JSON.parse(await readFile(join(ws, 'codecaine.docs.json'), 'utf8'))); } });
    expect((await h.activate()).status).toBe('waiting');
    expect(seen).toEqual([]);
    await writeFile(manifest, JSON.stringify({ exclude: ['drafts/**'] }));
    expect((await h.activate()).status).toBe('activated');
    expect(seen).toEqual([{ exclude: ['drafts/**'] }]);
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('a deleted registry entry does not prevent rediscovery of live workspaces', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'docs-retired-')));
  try {
    const retired = join(root, 'worktree');
    await mkdir(retired);
    await rm(retired, { recursive: true });
    const h = harness({ health: [], workspaces: [retired, root], filesystem: true });
    expect(await h.activate()).toEqual({ status: 'activated' });
    expect(h.calls.filter(call => call.startsWith('discover:'))).toEqual(['discover:candidate:' + root]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a returning workspace and a broken symlink both prevent activation', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'docs-returning-')));
  try {
    const retired = join(root, 'worktree');
    const h = harness({ health: [], workspaces: [retired, root], filesystem: true,
      onDiscover: async () => { await mkdir(retired); } });
    expect(await h.activate()).toEqual({ status: 'aborted' });
    expect(h.swaps).toEqual([]);
    await symlink(join(root, 'absent'), join(root, 'link'));
    const broken = harness({ health: [], workspaces: [join(root, 'link')], filesystem: true });
    expect(await broken.activate()).toEqual({ status: 'aborted' });
    expect(broken.swaps).toEqual([]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('supervisor snapshots require the service root and compare absent and moved paths', async () => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'docs-workspaces-')));
  try {
    const old = join(root, 'deleted');
    const link = join(root, 'linked');
    await symlink(root, link);
    const read = () => workspaceSnapshot([old, link], root);
    const before = await read();
    expect(before?.get(old)).toBeNull();
    expect(await workspaceSnapshot([root], old)).toBeUndefined();
    expect(sameWorkspaces(before!, await read())).toBe(true);
    await rm(link);
    await mkdir(link);
    expect(sameWorkspaces(before!, await read())).toBe(false);
    const moved = await read();
    await mkdir(old);
    expect(sameWorkspaces(moved!, await read())).toBe(false);
    const returned = await read();
    await rm(old, { recursive: true });
    expect(sameWorkspaces(returned!, await read())).toBe(false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

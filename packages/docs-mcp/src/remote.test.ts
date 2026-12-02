import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capabilitiesPageRoute, CENTRAL_PROJECTS_TTL_MS, centralProjects, clientReply, endpoint, isHybrid, mapPath, remoteSettings, routeCall, settingsForCall } from './remote';

const settings = (env: Record<string, string>) => remoteSettings({ CODECAINE_DOCS_REMOTE_URL: 'https://docs.example.test', ...env })!;

test('the path map takes the longest matching prefix and keeps the rest of the path', () => {
  const map = settings({ CODECAINE_DOCS_REMOTE_PATH_MAP: '/home/u/kb=/srv/kb:/home/u/kb/media=/srv/media' });
  expect(mapPath(map, '/home/u/kb/pages/a')).toBe('/srv/kb/pages/a');
  expect(mapPath(map, '/home/u/kb/media/clip.mp4')).toBe('/srv/media/clip.mp4');
  expect(mapPath(map, '/home/u/kb')).toBe('/srv/kb');
});

test('a sibling prefix, a path outside every prefix and a trailing slash map as expected', () => {
  const map = settings({ CODECAINE_DOCS_REMOTE_PATH_MAP: '/a=/remote/a/' });
  expect(mapPath(map, '/a-2/page')).toBeUndefined();
  expect(mapPath(map, '/b')).toBeUndefined();
  expect(mapPath(map, '/a/')).toBe('/remote/a');
  expect(mapPath(map, '/a/..notes')).toBe('/remote/a/..notes');
  expect(mapPath(settings({ CODECAINE_DOCS_REMOTE_PATH_MAP: '/a=/' }), '/a/x')).toBe('/x');
});

test('hybrid routing: a listed project goes remote, another project stays local on the local workspace, and a named workspace is resolved', () => {
  const hybrid = settings({ CODECAINE_DOCS_REMOTE_PATH_MAP: '/home/u/kb=/srv/kb', CODECAINE_DOCS_REMOTE_WORKSPACE: '/srv/kb', CODECAINE_DOCS_REMOTE_PROJECTS: 'kb-1' });
  expect(routeCall(hybrid, '/home/u/repo', { project: 'kb-1' })).toEqual({ remote: true, workspace: '/srv/kb' });
  expect(routeCall(hybrid, '/home/u/kb', { project: 'code-2' }, { localWorkspace: '/home/u/repo' })).toEqual({ remote: false, workspace: '/home/u/repo' });
  expect(routeCall(hybrid, '/home/u/repo', {})).toEqual({ remote: false, workspace: '/home/u/repo' });
  expect(routeCall(hybrid, '/home/u/repo', { workspace: '/home/u/kb/../kb/x' })).toEqual({ remote: true, workspace: '/srv/kb/x' });
  const task = { remote: true, workspace: '/srv/kb' };
  expect(routeCall(hybrid, '/home/u/repo', { task_id: 't' }, { known: task })).toBe(task);
});

test('an endpoint keeps the base path of the remote URL', () => {
  expect(endpoint('https://host.test/docs', '/rpc').href).toBe('https://host.test/docs/rpc');
  expect(endpoint('https://host.test/docs/', '/health').href).toBe('https://host.test/docs/health');
  expect(endpoint('https://host.test', '/tools').href).toBe('https://host.test/tools');
});

test('a remote reply drops the server file path and keeps its image, and a local reply keeps both', () => {
  const data = { ok: true, svg_path: '/srv/tmp/flow.svg', program: 'seq' };
  const reply = { content: [{ type: 'text', text: JSON.stringify(data) }, { type: 'image', data: 'iVBORw0K', mimeType: 'image/png' }], structuredContent: data };
  const remote = clientReply(reply, { remote: true, workspace: '/srv/kb' });
  expect(remote.structuredContent as unknown).toEqual({ ok: true, program: 'seq' });
  expect(remote.content).toEqual([{ type: 'text', text: JSON.stringify({ ok: true, program: 'seq' }) }, reply.content[1]!]);
  expect(clientReply(reply, { remote: false, workspace: '/home/u/kb' })).toBe(reply);
});

test('hybrid routing: a call that names a Codebase id goes to the central server, on its default workspace', () => {
  const hybrid = settings({ CODECAINE_DOCS_REMOTE_PATH_MAP: '/home/u/kb=/srv/kb', CODECAINE_DOCS_REMOTE_WORKSPACE: '/srv', CODECAINE_DOCS_REMOTE_PROJECTS: 'kb-1' });
  expect(routeCall(hybrid, '/home/u/repo', { codebase: 'ent_TEST0000000000000000000001' })).toEqual({ remote: true, workspace: '/srv' });
  // A local workspace argument does not keep the call local: only the central server maps the id.
  expect(routeCall(hybrid, '/home/u/repo', { codebase: 'ent_TEST0000000000000000000001', workspace: '/home/u/repo' })).toEqual({ remote: true, workspace: '/srv' });
  expect(routeCall(hybrid, '/home/u/repo', { codebase: 'ent_TEST0000000000000000000001', workspace: '/home/u/kb' })).toEqual({ remote: true, workspace: '/srv/kb' });
  // A value that is no ent_ id routes as before.
  expect(routeCall(hybrid, '/home/u/repo', { codebase: 'knowledge-system' })).toEqual({ remote: false, workspace: '/home/u/repo' });
  expect(routeCall(null, '/home/u/repo', { codebase: 'ent_TEST0000000000000000000001' })).toEqual({ remote: false, workspace: '/home/u/repo' });
});

test('a docs_capabilities cursor page follows the route of the last first page, so a Codebase lookup keeps its server', () => {
  const hybrid = settings({ CODECAINE_DOCS_REMOTE_WORKSPACE: '/srv', CODECAINE_DOCS_REMOTE_PROJECTS: 'kb-1' });
  const first = routeCall(hybrid, '/home/u/repo', { codebase: 'ent_TEST0000000000000000000001' });
  expect(first).toEqual({ remote: true, workspace: '/srv' });
  const known = capabilitiesPageRoute('docs_capabilities', { cursor: '1:5' }, first);
  expect(routeCall(hybrid, '/home/u/repo', { cursor: '1:5' }, { known })).toEqual(first);
  // Without the recorded route the same page would go local.
  expect(routeCall(hybrid, '/home/u/repo', { cursor: '1:5' })).toEqual({ remote: false, workspace: '/home/u/repo' });
  // A first page, a named workspace or another tool never takes the recorded route.
  expect(capabilitiesPageRoute('docs_capabilities', {}, first)).toBeUndefined();
  expect(capabilitiesPageRoute('docs_capabilities', { cursor: '1:5', workspace: '/home/u/repo' }, first)).toBeUndefined();
  expect(capabilitiesPageRoute('docs_read', { cursor: '1:5' }, first)).toBeUndefined();
});

test('the word central in the project list is hybrid mode with no hand list, and the ids beside it stay an override', () => {
  const only = settings({ CODECAINE_DOCS_REMOTE_PROJECTS: 'central' });
  expect([only.central, only.projects, isHybrid(only)]).toEqual([true, [], true]);
  const mixed = settings({ CODECAINE_DOCS_REMOTE_PROJECTS: 'central,kb-1' });
  expect([mixed.central, mixed.projects]).toEqual([true, ['kb-1']]);
  const listed = settings({ CODECAINE_DOCS_REMOTE_PROJECTS: 'kb-1' });
  expect([listed.central, isHybrid(listed)]).toEqual([false, true]);
  expect(isHybrid(settings({}))).toBe(false);
  // Hybrid with no list: a call with no project stays on the local workspace, never on the remote server.
  expect(routeCall(only, '/home/u/repo', {})).toEqual({ remote: false, workspace: '/home/u/repo' });
});

/**
 * A fake central server that answers POST /rpc docs_capabilities in pages of one project each, with next_cursor.
 * `asks` holds each request, and `down` makes it fail.
 */
function centralServer(ids: string[]) {
  const asks: { url: string; auth: string | null; body: any }[] = [];
  const server = { ids, down: false, asks };
  const fetcher = (async (input: URL | RequestInfo, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}'));
    asks.push({ url: String(input), auth: new Headers(init?.headers).get('authorization'), body });
    if (init?.method !== 'POST' || !String(input).endsWith('/rpc') || body.name !== 'docs_capabilities') return new Response('not found', { status: 404 });
    if (server.down) return new Response('down', { status: 502 });
    const at = body.arguments?.cursor === undefined ? 0 : Number(body.arguments.cursor);
    const projects = server.ids.slice(at, at + 1).map(id => ({ id, name: id }));
    const next_cursor = at + 1 < server.ids.length ? String(at + 1) : null;
    return Response.json({ structuredContent: { scope: { workspace: body.workspace }, projects, next_cursor } });
  }) as typeof fetch;
  return { server, fetcher };
}

test('hybrid with central: a project the central server lists routes remote at call time, with no hand list', async () => {
  const central = settings({ CODECAINE_DOCS_REMOTE_WORKSPACE: '/srv', CODECAINE_DOCS_REMOTE_PROJECTS: 'central,pinned-1' });
  const { server, fetcher } = centralServer(['kb-1', 'new-corpus-2']);
  const lookup = centralProjects(central, { fetch: fetcher });
  const route = async (project: string) => routeCall(await settingsForCall(central, { project }, lookup), '/home/u/repo', { project });
  expect(await route('new-corpus-2')).toEqual({ remote: true, workspace: '/srv' });
  expect(await route('local-3')).toEqual({ remote: false, workspace: '/home/u/repo' });
  // A listed id routes remote with no ask, even when the central server does not list it.
  expect(await route('pinned-1')).toEqual({ remote: true, workspace: '/srv' });
  // One ask reads both pages of docs_capabilities on the remote workspace, following next_cursor.
  expect(server.asks.map(a => [a.url, a.body])).toEqual([
    ['https://docs.example.test/rpc', { workspace: '/srv', name: 'docs_capabilities', arguments: {} }],
    ['https://docs.example.test/rpc', { workspace: '/srv', name: 'docs_capabilities', arguments: { cursor: '1' } }],
  ]);
  // A call that names no project asks nothing.
  expect(await settingsForCall(central, {}, lookup)).toBe(central);
  expect(server.asks).toHaveLength(2);
});

test('the central project list is kept for its TTL, asked again after it, and a failed ask keeps the last list for a TTL', async () => {
  let clock = 1_000_000;
  const central = settings({ CODECAINE_DOCS_REMOTE_WORKSPACE: '/srv', CODECAINE_DOCS_REMOTE_PROJECTS: 'central' });
  const { server, fetcher } = centralServer(['kb-1']);
  const lookup = centralProjects(central, { fetch: fetcher, now: () => clock });
  expect(await lookup()).toEqual(['kb-1']);
  server.ids = ['kb-1', 'added-2'];
  clock += CENTRAL_PROJECTS_TTL_MS - 1;
  expect(await lookup()).toEqual(['kb-1']);
  clock += 2;
  expect(await lookup()).toEqual(['kb-1', 'added-2']);
  expect(server.asks).toHaveLength(3);
  server.down = true;
  clock += CENTRAL_PROJECTS_TTL_MS;
  expect(await lookup()).toEqual(['kb-1', 'added-2']);
  expect(server.asks).toHaveLength(4);
  // The failure is kept for a TTL: the next calls use the last good list and ask nothing.
  clock += CENTRAL_PROJECTS_TTL_MS - 1;
  expect(await lookup()).toEqual(['kb-1', 'added-2']);
  expect(server.asks).toHaveLength(4);
  // A first ask that fails gives no list: each project call stays local.
  expect(await centralProjects(central, { fetch: fetcher })()).toEqual([]);
  // With no remote workspace there is nothing to ask.
  const before = server.asks.length;
  expect(await centralProjects(settings({ CODECAINE_DOCS_REMOTE_PROJECTS: 'central' }), { fetch: fetcher })()).toEqual([]);
  expect(server.asks).toHaveLength(before);
});

test('the CLI keeps the central list in a file across processes, for the same server only, and sends the token', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'central-projects-'));
  try {
    const tokenFile = join(dir, 'token');
    await Bun.write(tokenFile, 'tok\n');
    const file = join(dir, 'state', 'central-projects.json');
    const central = settings({ CODECAINE_DOCS_REMOTE_WORKSPACE: '/srv', CODECAINE_DOCS_REMOTE_PROJECTS: 'central', CODECAINE_DOCS_REMOTE_TOKEN_FILE: tokenFile });
    const { server, fetcher } = centralServer(['kb-1']);
    expect(await centralProjects(central, { fetch: fetcher, file })()).toEqual(['kb-1']);
    expect(server.asks[0]!.auth).toBe('Bearer tok');
    // The next process reads the file within the TTL and asks nothing.
    expect(await centralProjects(central, { fetch: fetcher, file })()).toEqual(['kb-1']);
    expect(server.asks).toHaveLength(1);
    // Another server's list is not used.
    const other = remoteSettings({ CODECAINE_DOCS_REMOTE_URL: 'https://other.example.test', CODECAINE_DOCS_REMOTE_WORKSPACE: '/srv', CODECAINE_DOCS_REMOTE_PROJECTS: 'central' })!;
    expect(await centralProjects(other, { fetch: fetcher, file })()).toEqual(['kb-1']);
    expect(server.asks.map(a => a.url)).toEqual(['https://docs.example.test/rpc', 'https://other.example.test/rpc']);
    // A failed ask is kept in the file too: the next process within the TTL keeps the last good list and asks nothing.
    server.down = true;
    const later = () => Date.now() + CENTRAL_PROJECTS_TTL_MS;
    expect(await centralProjects(other, { fetch: fetcher, file, now: later })()).toEqual(['kb-1']);
    expect(await centralProjects(other, { fetch: fetcher, file, now: later })()).toEqual(['kb-1']);
    expect(server.asks).toHaveLength(3);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

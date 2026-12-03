import { afterAll, beforeAll, expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CLI_PATH } from '../lifecycle';
import { createInteractionService } from '../service';

// An in-process docs service behind a bearer token stands in for the central hub on another machine. The bridge and
// the CLI run as real child processes in remote mode, and read files from a laptop folder that the hub never sees.
let root: string, serverWs: string, laptop: string, tokenFile: string, url: string, project: string;
let hub: ReturnType<typeof Bun.serve>;
const token = 'hub-token';
const service = createInteractionService({ judgmentEngine: null });
const doc = { schemaVersion: 1, id: 'page', title: 'Page', root: 'root', blocks: { root: { id: 'root', type: 'paragraph', props: {}, children: [] } } };
const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const call = async (name: string, args: Record<string, unknown> = {}) => (await service.call(serverWs, name, args)).structuredContent as any;
const assetsOf = (sub: string) => readdir(join(serverWs, 'page', 'assets', sub)).catch(() => [] as string[]);
async function task(readStyle = true) {
  const id = (await call('docs_begin')).task_id as string;
  if (readStyle) await call('docs_guidance', { task_id: id, topic: 'style' });
  return id;
}
/** A raw-body agent upload to the hub's asset route, as the bridge sends it. */
const rawUpload = (headers: Record<string, string>, body: BodyInit, filename = 'raw.png') =>
  fetch(`${url}/projects/${project}/api/assets?${new URLSearchParams({ bundlePath: 'page', filename })}`, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'image/png', ...headers }, body });
const remoteEnv = () => ({ ...process.env, CODECAINE_ENV_FILE: join(root, 'no-env'), CODECAINE_DOCS_STATE_DIR: join(root, 'client-state'), CODECAINE_DOCS_REMOTE_URL: url, CODECAINE_DOCS_REMOTE_TOKEN_FILE: tokenFile, CODECAINE_DOCS_REMOTE_WORKSPACE: serverWs }) as Record<string, string>;

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'docs-asset-file-')));
  serverWs = join(root, 'server'); laptop = join(root, 'laptop');
  await mkdir(join(serverWs, 'page'), { recursive: true }); await mkdir(laptop, { recursive: true });
  await writeFile(join(serverWs, 'codecaine.docs.json'), JSON.stringify({ name: 'kb', docsRoot: '.' }));
  await writeFile(join(serverWs, 'page', 'doc.json'), JSON.stringify(doc));
  await writeFile(join(laptop, 'shot.png'), png);
  await writeFile(join(laptop, 'demo.mp4'), new Uint8Array([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70]));
  tokenFile = join(root, 'token'); await writeFile(tokenFile, token);
  hub = Bun.serve({ hostname: '127.0.0.1', port: 0, async fetch(request) {
    if (request.headers.get('authorization') !== `Bearer ${token}`) return new Response('Unauthorized', { status: 401 });
    const { pathname } = new URL(request.url);
    if (pathname === '/health') return Response.json({ service: 'codecaine-docs' });
    if (pathname === '/tools') return Response.json({ tools: service.listTools() });
    if (pathname === '/rpc') { const body = await request.json() as any; return Response.json(await service.call(body.workspace, body.name, body.arguments)); }
    const match = pathname.match(/^\/projects\/([^/]+)\/api\//);
    return match ? service.uiRequest(match[1]!, request) : new Response('Not found', { status: 404 });
  } });
  url = `http://127.0.0.1:${hub.port}`;
  project = (await call('docs_capabilities')).projects[0].id;
});
afterAll(async () => { hub.stop(true); service.close(); await rm(root, { recursive: true, force: true }); });

test('the MCP bridge in remote mode uploads a laptop file by file_path, and refuses base64 with file_path or neither', async () => {
  const mcp = new Client({ name: 'asset-qa', version: '1.0' });
  await mcp.connect(new StdioClientTransport({ command: process.execPath, args: [CLI_PATH, 'mcp', '--workspace', laptop], env: remoteEnv() }));
  try {
    const invoke = async (name: string, args: Record<string, unknown> = {}) => (await mcp.callTool({ name, arguments: args })).structuredContent as any;
    const id = (await invoke('docs_begin')).task_id;
    await invoke('docs_guidance', { task_id: id, topic: 'style' });
    const uploaded = await invoke('docs_asset_upload', { task_id: id, project, path: 'page', file_path: 'shot.png' });
    expect(uploaded.response.src).toBe('./assets/images/shot.png');
    expect(new Uint8Array(await readFile(join(serverWs, 'page', 'assets', 'images', 'shot.png')))).toEqual(png);
    const both = await invoke('docs_asset_upload', { task_id: id, project, path: 'page', file_path: 'shot.png', base64: 'AAAA', filename: 'b.png', content_type: 'image/png' });
    const neither = await invoke('docs_asset_upload', { task_id: id, project, path: 'page' });
    expect(both.issues[0].message).toBe('Send exactly one of base64 or file_path, not base64 and file_path.');
    expect(neither.issues[0].message).toBe('Send exactly one of file_path or base64.');
    expect(await assetsOf('images')).toEqual(['shot.png']);
  } finally { await mcp.close(); }
});

test('the docs CLI uploads a laptop video by absolute file_path into the page videos folder', async () => {
  const id = await task();
  const proc = Bun.spawn([process.execPath, CLI_PATH, 'call', 'docs_asset_upload', '--args', JSON.stringify({ task_id: id, project, path: 'page', file_path: join(laptop, 'demo.mp4') }), '--workspace', laptop], { env: remoteEnv(), stdout: 'pipe', stderr: 'pipe' });
  const [out, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  expect(code).toBe(0);
  expect(JSON.parse(out).structuredContent.response).toMatchObject({ src: './assets/videos/demo.mp4', content_type: 'video/mp4', size: 8 });
  expect(await assetsOf('videos')).toEqual(['demo.mp4']);
});

test.each([
  ['no task_id header on a raw body', async () => ({}), 'Call docs_begin in this workspace before editing, then include task_id.'],
  ['an unknown task_id', async () => ({ 'x-docs-task-id': 'no-such-task' }), 'Unknown or ended task_id for this workspace.'],
])('the hub refuses an agent upload with %s and writes nothing', async (_case, headers, refusal) => {
  const before = await assetsOf('images');
  const response = await rawUpload(await headers(), png, 'refused.png');
  expect(response.status).toBe(400);
  expect((await response.json() as any).detail).toContain(refusal);
  expect(await assetsOf('images')).toEqual(before);
});

test('the hub accepts an agent upload immediately after docs_begin without a separate style read', async () => {
  const id = await task(false);
  const response = await rawUpload({ 'x-docs-task-id': id }, png, 'direct-after-begin.png');
  expect(response.status).toBe(201);
  expect((await response.json() as any).src).toBe('./assets/images/direct-after-begin.png');
  expect(new Uint8Array(await readFile(join(serverWs, 'page', 'assets', 'images', 'direct-after-begin.png')))).toEqual(png);
});

test('a Docs Workbench multipart upload with no task still lands', async () => {
  const form = new FormData();
  form.append('file', new File([png], 'browser.png', { type: 'image/png' }));
  form.append('bundlePath', 'page');
  const response = await fetch(`${url}/projects/${project}/api/assets`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form });
  expect(response.status).toBe(201);
  expect((await response.json() as any).src).toBe('./assets/images/browser.png');
  expect(new Uint8Array(await readFile(join(serverWs, 'page', 'assets', 'images', 'browser.png')))).toEqual(png);
});

test('the hub refuses an agent image stream past 20 MiB with 413 and leaves no partial or temp file', async () => {
  const before = await assetsOf('images');
  const response = await rawUpload({ 'x-docs-task-id': await task() }, new Uint8Array(20 * 1024 * 1024 + 1), 'big.png');
  expect(response.status).toBe(413);
  expect(await assetsOf('images')).toEqual(before);
});

test('the server tool refuses file_path, so a hub never reads a path a client sent', async () => {
  const result = await call('docs_asset_upload', { task_id: await task(), project, path: 'page', file_path: join(serverWs, 'codecaine.docs.json') });
  expect(result.ok).toBe(false);
  expect(result.issues[0].path).toBe('/file_path');
  expect(await assetsOf('attachments')).toEqual([]);
});

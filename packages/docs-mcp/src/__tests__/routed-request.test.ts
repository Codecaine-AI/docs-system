import { expect, test } from 'bun:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { writeDaemonState, PACKAGE_ROOT } from '../lifecycle';
import { startMcp } from '../mcp';

const envelope = (data: Record<string, unknown>, isError = false) => ({
  content: [{ type: 'text', text: JSON.stringify(data) }],
  structuredContent: data,
  ...(isError ? { isError } : {}),
});

test('CLI and MCP preserve routed request bytes, replies, and caller effects', async () => {
  const root = await mkdtemp(join(tmpdir(), 'routed-request-'));
  const workspace = join(root, 'client');
  const state = join(root, 'cli-state');
  const mcpState = join(root, 'mcp-state');
  const images = join(root, 'codecaine-docs-images');
  const transcript: unknown[] = [];
  const runIds = new Map<string, number>();
  const previousEnv = { ...process.env };
  const remoteWorkspace = '/remote/project';
  const clean = (text: string) => text.replaceAll(root, '<fixture>').replace(
    /(?<=\/codecaine-docs-images\/)[0-9a-f-]{36}(?=\.png)/g, '<image>',
  );

  const cli = async (name: string, args: Record<string, unknown> = {}) => {
    const { argv, exitCode } = process;
    const { log, error } = console;
    const stdout: string[] = [];
    const stderr: string[] = [];
    process.argv = [process.execPath, 'cli.ts', 'call', name, '--args', JSON.stringify(args), '--workspace', workspace];
    process.exitCode = 0;
    console.log = (value) => stdout.push(clean(String(value)) + '\n');
    console.error = (value) => stderr.push(clean(String(value)) + '\n');
    try {
      // Each import runs a fresh one-shot CLI, including loading the task route file.
      await import(`../cli.ts?invocation=${transcript.length}`);
      transcript.push({ caller: 'cli', name, stdout, stderr, exit: process.exitCode });
    } finally {
      process.argv = argv;
      process.exitCode = exitCode;
      console.log = log;
      console.error = error;
    }
  };

  // Loopback fixture in this process. Both callers use their actual transports and disk paths.
  const fixture = Bun.serve({
    hostname: '127.0.0.1', port: 0,
    async fetch(request) {
      const url = new URL(request.url);
      const pathname = url.pathname.replace(/^\/prefix/, '');
      const peer = url.pathname.startsWith('/prefix/') ? 'remote' : 'local';
      const headers = [...request.headers].filter(([name]) => ['authorization', 'content-type', 'x-docs-task-id'].includes(name));
      const body = request.body ? await request.text() : undefined;
      let requestBytes = body;
      if (pathname === '/rpc' && body) {
        const id = /"runId":"([^"]+)"/.exec(body)?.[1];
        if (id) {
          if (!runIds.has(id)) runIds.set(id, runIds.size + 1);
          requestBytes = body.replace(`"runId":"${id}"`, `"runId":"<run ${runIds.get(id)}>"`);
        }
      }
      transcript.push({ peer, path: url.pathname + url.search, method: request.method, headers, body: requestBytes && clean(requestBytes) });
      if (pathname === '/health') return Response.json({ service: 'codecaine-docs', pid: 42 });
      if (pathname === '/projects/remote-project/api/assets') return Response.json({ url: '/asset/upload.png' });
      if (pathname !== '/rpc' || !body) throw new Error(`Unexpected request ${pathname}`);
      const { name, arguments: args } = JSON.parse(body);
      if (name === 'docs_capabilities') {
        return Response.json(envelope({ ok: true, scope: { workspace: '/server/canonical-project' } }));
      }
      if (name === 'docs_begin') {
        const data = envelope({ ok: !args.fail, task_id: args.id ?? (args.fail ? 'failed-task' : 'task') }, !!args.fail);
        return Response.json(data, { status: args.httpStatus ?? 200 });
      }
      if (name === 'docs_render') return Response.json({
        ...envelope({ ok: true, svg_path: '/server/render.svg' }),
        content: [{ type: 'text', text: 'server file' }, { type: 'image', mimeType: 'image/png', data: 'cG5n' }],
      });
      return Response.json(envelope({ ok: true, peer }));
    },
  });

  try {
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('CODECAINE_DOCS_REMOTE_')) delete process.env[key];
    }
    Object.assign(process.env, {
      CODECAINE_ENV_FILE: join(root, 'no-env'),
      CODECAINE_DOCS_STATE_DIR: state,
      CODECAINE_DOCS_REMOTE_URL: `${fixture.url.origin}/prefix`,
      CODECAINE_DOCS_REMOTE_PROJECTS: 'remote-project',
      CODECAINE_DOCS_REMOTE_WORKSPACE: remoteWorkspace,
      CODECAINE_DOCS_REMOTE_PATH_MAP: `${workspace}/mapped=${remoteWorkspace}`,
      AI_AGENT: 'route-contract',
      T3CODE_THREAD_ID: 'synthetic-thread',
      TMPDIR: root,
    });
    await mkdir(workspace);
    await mkdir(images);
    await writeFile(join(workspace, 'upload.png'), 'local asset bytes');
    const localDaemon = { url: fixture.url.origin, token: 'fixture', pid: 42, packageRoot: PACKAGE_ROOT, startedAt: '' };
    await writeDaemonState(localDaemon);

    await cli('docs_capabilities', { workspace: join(workspace, 'mapped') });
    await cli('docs_begin', { project: 'remote-project' });
    await cli('docs_read', { task_id: 'task', project: 'local-project' });
    await cli('docs_guidance', { topic: 'style' });
    await cli('docs_begin', { project: 'remote-project', fail: true });
    await cli('docs_begin', { project: 'remote-project', id: 'http-task', httpStatus: 422 });
    await cli('docs_read', { task_id: 'http-task' });
    await cli('docs_asset_upload', { project: 'remote-project', task_id: 'task', path: 'page', file_path: 'upload.png' });
    await cli('docs_asset_upload', { project: 'remote-project', path: 'page', file_path: '' });
    await cli('docs_asset_upload', { project: 'remote-project', file_path: null, base64: 'cG5n' });
    await cli('docs_render', { project: 'remote-project' });
    const imageFiles = await readdir(images);
    transcript.push({
      routes: await readFile(join(state, 'remote-tasks.json'), 'utf8'),
      images: await Promise.all(imageFiles.map(async (file) => ({
        path: clean(join(images, file)), base64: await readFile(join(images, file), 'base64'),
      }))),
    });

    process.env.CODECAINE_DOCS_STATE_DIR = mcpState;
    await writeDaemonState(localDaemon);
    const input = new PassThrough();
    const output = new PassThrough();
    const frames: string[] = [];
    output.on('data', (chunk: Buffer) => frames.push(chunk.toString('utf8')));
    const { stdin, stdout } = process;
    const server = await (async () => {
      Object.defineProperty(process, 'stdin', { value: input });
      Object.defineProperty(process, 'stdout', { value: output });
      try {
        return await startMcp(workspace);
      } finally {
        Object.defineProperty(process, 'stdin', { value: stdin });
        Object.defineProperty(process, 'stdout', { value: stdout });
      }
    })();
    const client = new Client({ name: 'route-contract', version: '1' });
    const mcp = async (name: string, args: Record<string, unknown> = {}) => {
      frames.length = 0;
      try {
        const result = await client.callTool({ name, arguments: args });
        transcript.push({ caller: 'mcp', name, result: JSON.stringify(result) });
      } catch (error) {
        transcript.push({ caller: 'mcp', name, error: String(error) });
      }
      transcript.push({ stdio: frames.join('') });
    };
    try {
      await client.connect(new StdioServerTransport(output, input));
      await mcp('docs_capabilities', { workspace: join(workspace, 'mapped') });
      await mcp('docs_begin', { project: 'remote-project' });
      await mcp('docs_read', { task_id: 'task', project: 'local-project' });
      await mcp('docs_begin', { project: 'local-project', id: 'local-task' });
      await mcp('docs_begin', { project: 'remote-project', fail: true });
      await mcp('docs_guidance', { topic: 'style' });
      await mcp('docs_read', { task_id: 'failed-task', project: 'local-project' });
      await mcp('docs_asset_upload', { project: 'remote-project', task_id: 'task', path: 'page', file_path: 'upload.png' });
      await mcp('docs_asset_upload', { project: 'remote-project', path: 'page', file_path: '' });
      await mcp('docs_asset_upload', { project: 'remote-project', file_path: null, base64: 'cG5n' });
      await mcp('docs_render', { project: 'remote-project' });
      await mcp('docs_begin', { project: 'remote-project', fail: true, id: 'http-task', httpStatus: 422 });
      await mcp('docs_read', { task_id: 'http-task', project: 'local-project' });
      await mcp('docs_begin', { project: 'remote-project', fail: true, httpStatus: 503 });
      await mcp('docs_read', { project: 'remote-project' });
    } finally {
      await client.close();
      await server.close();
      input.destroy();
      output.destroy();
    }
    transcript.push({
      mcpState: (await readdir(mcpState)).sort(),
      imagesAfterMcp: (await readdir(images)).length,
    });
    expect(transcript.map((event) => JSON.stringify(event)).join('\n')).toMatchSnapshot();
  } finally {
    await fixture.stop(true);
    for (const key of Object.keys(process.env)) if (!(key in previousEnv)) delete process.env[key];
    Object.assign(process.env, previousEnv);
    await rm(root, { force: true, recursive: true });
  }
});

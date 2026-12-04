import { createHash, randomBytes } from 'node:crypto';
import { watch, existsSync } from 'node:fs';
import { mkdir, readFile, writeFile, rename, copyFile, rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createRegistrySaver, localBrowserRequest, mergeDiscovery, projectRoute, readRegistry, replyDiscovery, writeRegistry } from './registry';
import { directoryHtml } from './home';
import { DESIGN_SYSTEM_PREFIX, designSystemAssets } from './design-system-assets';
import { deviceSearchRoots, emptyDeviceScan, scanDevice, scanWarning, type DeviceScan } from './device-discovery';
import { currentEnv, readSetting } from '../codecaine-env';
import { Config as EffectConfig, Data, Effect } from 'effect';
import { createActivator } from './activation';
import { canActivate, createBackoff, createStateLog, rotateLog } from './activation-policy';
import { hasUpstreamKey, loadUpstreamKey, UPSTREAM_KEY_HEADER, upstreamRefusal, viewerEnabled } from './upstream-guard';
import { exitOnRootMarkerProblems, ROOT_MARKER_EXIT } from '../root-marker';
// The supervisor stays a Promise script: Bun.serve, file watchers, timers and child processes drive it. Each step that
// can fail (a build, a runtime or viewer start, a discovery) is an Effect with a SupervisorError, run where it is used.
// Background processes do not inherit the shell. Each child gets the process environment over the shared env file
// (currentEnv, codecaine-env.ts), as when the supervisor copied that file into its own environment.

/** A supervisor step failed. The message is what the status and background.log report. */
class SupervisorError extends Data.TaggedError('SupervisorError')<{ readonly message: string }> {}
const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new SupervisorError({ message: cause instanceof Error ? cause.message : String(cause) }) });
// Start checks, before any lock or file write: each CODECAINE_DOCS_REQUIRED_ROOTS root has a valid marker, and a set key file holds a key.
exitOnRootMarkerProblems();
const upstreamKeyFile = loadUpstreamKey();
if (!upstreamKeyFile.ok) { console.error(`[docs] ${upstreamKeyFile.problem}`); process.exit(ROOT_MARKER_EXIT); }
const upstreamKey = upstreamKeyFile.key;
const viewerOn = viewerEnabled();

type Config = { sourceRoot: string; workspace: string; port: number; stateDirectory: string; legacyPort?: number };
type Runtime = { process: ReturnType<typeof Bun.spawn>; url: string; hash: string; file: string };
const configFile = readSetting(EffectConfig.String('CODECAINE_DOCS_BACKGROUND_CONFIG').pipe(EffectConfig.withDefault(join(homedir(), '.local/state/codecaine-docs/background.json'))));
const config = JSON.parse(await readFile(configFile, 'utf8')) as Config;
const stateDir = config.stateDirectory;
// launchd appends stdout and stderr here (install-background.py StandardOutPath); nothing else rotates it.
const logFile = join(stateDir, 'background.log');
const LOG_MAX_BYTES = 5 * 1024 * 1024;
const LOG_ROTATE_MS = 10 * 60 * 1000;
async function rotateBackgroundLog() {
  try { if (await rotateLog(logFile, LOG_MAX_BYTES)) console.error(`[docs] Rotated ${logFile} to ${logFile}.1`); }
  catch (e) { console.error(`[docs] Could not rotate ${logFile}: ${e}`); }
}
await rotateBackgroundLog();
const packageRoot = join(config.sourceRoot, 'packages/docs-mcp');
const coreRoot = resolve(config.sourceRoot, '..');
const webRoot = join(config.sourceRoot, 'packages/docs-workbench/web');
// The home page links the design-system files here, from the package the docs-mcp source resolves.
const designSystemAsset = designSystemAssets(packageRoot);
const registryFile = join(stateDir, 'projects.json');
const builds = join(stateDir, 'builds');
await mkdir(builds, { recursive: true, mode: 0o700 });
let registry = await readRegistry(registryFile, config.workspace);
await writeRegistry(registryFile, registry);
const tokenFile = join(stateDir, 'service-token');
let token: string;
try { token = (await readFile(tokenFile, 'utf8')).trim(); } catch { token = randomBytes(32).toString('hex'); await writeFile(tokenFile, token, { mode: 0o600 }); }
let active: Runtime | undefined;
let candidate: Runtime | undefined;
let busy = false;
let queued = false;
let activeRequests = 0;
let requestRevision = 0;
let error: string | null = null;
let buildState = 'starting';
let viewer: ReturnType<typeof Bun.spawn> | undefined;
let viteUrl = '';
let closing = false;
let registryRevision = 0;
let previousBuild: { hash: string; file: string } | undefined;
process.on('exit', () => { active?.process.kill(); candidate?.process.kill(); viewer?.kill(); });
const persist = createRegistrySaver(() => writeRegistry(registryFile, registry));
const watchers: ReturnType<typeof watch>[] = [];
const version = (await Bun.file(join(packageRoot, 'package.json')).json()).version;
const startedAt = new Date().toISOString();
function status() { return { service: 'codecaine-docs', pid: process.pid, version, startedAt, packageRoot, central: true, ready: !!active && (!viewerOn || !!viteUrl), viewer: viewerOn, build: active?.hash, buildState, error, port: server.port, projects: registry.projects.length, sourceRoot: config.sourceRoot }; }
async function runtimeFetch(runtime: Runtime, path: string, body?: unknown) {
  return fetch(new URL(path, runtime.url), { method: body === undefined ? 'GET' : 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) });
}
async function remember(discovery: any) {
  if (!discovery?.ok || typeof discovery.workspace !== 'string' || !Array.isArray(discovery.projects)) return;
  registry = mergeDiscovery(registry, discovery.workspace, discovery.projects);
  registryRevision++;
  await persist();
}
/** The complete discovery that an /rpc reply registers, from the runtime's /discovery. A failed read gives undefined, which remember ignores. */
const registration = (runtime: Runtime, reply: any): Promise<any> => replyDiscovery(reply, workspace => runtimeFetch(runtime, '/discovery', { workspace }).then(r => r.json()).catch(() => undefined));
/** A workspace's discovery on a runtime: docs_capabilities, then its complete discovery. */
const discoverOnEffect = (runtime: Runtime, workspace: string) => Effect.gen(function* () {
  const response = yield* attempt(() => runtimeFetch(runtime, '/rpc', { workspace, name: 'docs_capabilities', arguments: {} }));
  const result = yield* attempt(() => response.json() as Promise<any>);
  if (!response.ok || result.isError) return yield* new SupervisorError({ message: result.structuredContent?.detail ?? result.detail ?? 'Discovery failed' });
  return yield* attempt(() => registration(runtime, result.structuredContent));
});
/** Promise facade of discoverOnEffect. It rejects with SupervisorError. */
const discoverOn = (runtime: Runtime, workspace: string) => Effect.runPromise(discoverOnEffect(runtime, workspace));
/** Bundle the managed runtime with the hashes of its guidance sources, and keep the artifact under builds/ by its hash. */
const resolveCanvasAuthoringDir = (entry: string): { entryFile: string; authoringDir: string } => {
  const entryFile = createRequire(entry).resolve('@codecaine-ai/canvas/family-guides');
  return { entryFile, authoringDir: dirname(entryFile) };
};
const buildRuntime = Effect.gen(function* () {
  const entry = join(packageRoot, 'src/managed-runtime.ts');
  const sourcePaths = [
    'authoring-guidance.ts',
    'block-choice.ts',
    'visual-component-guidance.ts',
    'project-markdown.ts',
    'components/chart/guide.ts',
  ].map(p => `packages/docs-model/src/${p}`);
  sourcePaths.push(...yield* attempt(() => Array.fromAsync(new Bun.Glob('packages/docs-model/src/components/*/manifest.ts').scan(config.sourceRoot))));
  const { entryFile: canvasFamilyGuidesEntry, authoringDir: canvasAuthoringDir } = yield* attempt(() => Promise.resolve(resolveCanvasAuthoringDir(entry)));
  const resolvedSources: Array<{ key: string; file: string }> = [
    ...sourcePaths.map(path => ({ key: path, file: join(config.sourceRoot, path) })),
    { key: '@codecaine-ai/canvas/authoring/family-guides.ts', file: canvasFamilyGuidesEntry },
    ...['system-map', 'flow', 'hierarchy', 'state-machine', 'data-model'].map(id => ({
      key: `@codecaine-ai/canvas/authoring/guides/${id}.prompt.json`,
      file: join(canvasAuthoringDir, 'guides', `${id}.prompt.json`),
    })),
  ];
  const sourceHashes = Object.fromEntries(yield* Effect.forEach(resolvedSources, ({ key, file }) => attempt(() => readFile(file)).pipe(Effect.map(bytes => [key, createHash('sha256').update(bytes).digest('hex')] as const)), { concurrency: 'unbounded' }));
  const result = yield* attempt(() => Bun.build({ entrypoints: [entry], target: 'bun', format: 'esm', packages: 'bundle', define: { __DOCS_RUNTIME_SOURCES__: JSON.stringify(sourceHashes) } }));
  if (!result.success) return yield* new SupervisorError({ message: result.logs.map(String).join('\n') });
  const output = result.outputs[0];
  if (!output || result.outputs.length !== 1) return yield* new SupervisorError({ message: 'Managed runtime must produce one JavaScript artifact' });
  const bytes = yield* attempt(() => output.arrayBuffer());
  const hash = createHash('sha256').update(new Uint8Array(bytes)).digest('hex');
  const file = join(builds, `runtime-${hash}.mjs`);
  // The bundle's import.meta.url is the base for HarfBuzz's WASM and text-measure's ../fonts/*.ttf.
  yield* attempt(async () => {
    const copyAsset = async (source: string, dest: string) => {
      const asset = await readFile(source);
      if (existsSync(dest) && asset.equals(await readFile(dest))) return;
      const temporary = `${dest}.${randomBytes(8).toString('hex')}.tmp`;
      try {
        await writeFile(temporary, asset, { mode: 0o600, flag: 'wx' });
        await rename(temporary, dest);
      } finally {
        await rm(temporary, { force: true });
      }
    };
    const headless = createRequire(entry).resolve('@codecaine-ai/text-measure/headless');
    const wasm = createRequire(headless).resolve('harfbuzzjs/dist/harfbuzz.wasm');
    await copyAsset(wasm, join(builds, 'harfbuzz.wasm'));
    const sourceFonts = resolve(dirname(headless), '../fonts');
    const fonts = join(stateDir, 'fonts');
    await mkdir(fonts, { recursive: true, mode: 0o700 });
    for await (const name of new Bun.Glob('*.ttf').scan(sourceFonts)) {
      await copyAsset(join(sourceFonts, name), join(fonts, name));
    }
  });
  if (!existsSync(file)) yield* attempt(() => Bun.write(file, bytes));
  return { hash, file };
});
/** The first `{ ready, port }` JSON line a child prints on stdout. The child exiting first fails with `exited`. */
const readyPort = (reader: ReadableStreamDefaultReader<Uint8Array>, exited: () => Promise<string>) => Effect.gen(function* () {
  let buffer = '';
  for (;;) {
    const part = yield* attempt(() => reader.read());
    if (part.done) return yield* new SupervisorError({ message: yield* attempt(exited) });
    buffer += new TextDecoder().decode(part.value);
    for (const line of buffer.split('\n').slice(0, -1)) {
      const value: any = yield* Effect.try(() => JSON.parse(line)).pipe(Effect.orElseSucceed(() => undefined));
      if (value?.ready && Number.isInteger(value.port)) return value.port as number;
    }
    buffer = buffer.slice(buffer.lastIndexOf('\n') + 1);
  }
});
/** Read the rest of a child's stdout without keeping it, so the child never blocks on a full pipe. */
const drain = (reader: ReadableStreamDefaultReader<Uint8Array>) => { void (async () => { while (!(await reader.read()).done) { /* Discard. */ } })().catch(() => {}); };
/** Start a runtime build and wait for its ready line and a health check. A failed start kills the child. */
const startRuntimeEffect = (build: { hash: string; file: string }) => Effect.gen(function* () {
  const child = Bun.spawn([process.execPath, build.file], { cwd: config.sourceRoot, env: { ...currentEnv(), CODECAINE_DOCS_PACKAGE_ROOT: packageRoot, CODECAINE_DOCS_MANAGED: '1', CODECAINE_DOCS_RUNTIME_TOKEN: token, CODECAINE_DOCS_REGISTRY: registryFile, CODECAINE_DOCS_GLOBAL_THEMES: join(stateDir, 'themes'), CODECAINE_DOCS_BUILD: build.hash }, stdout: 'pipe', stderr: 'inherit' });
  const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
  return yield* Effect.gen(function* () {
    const port = yield* readyPort(reader, async () => `Runtime exited before ready (${await child.exited})`).pipe(
      Effect.timeoutOrElse({ duration: 30000, orElse: () => Effect.fail(new SupervisorError({ message: 'Runtime startup timed out' })) }),
    );
    const runtime = { process: child, url: `http://127.0.0.1:${port}`, ...build };
    const health = yield* attempt(async () => await (await runtimeFetch(runtime, '/health')).json() as any);
    if (health.service !== 'codecaine-docs-runtime' || health.build !== build.hash) return yield* new SupervisorError({ message: 'Replacement runtime failed its health check' });
    drain(reader);
    return runtime;
  }).pipe(Effect.tapError(() => Effect.sync(() => child.kill())));
});
/** Promise facade of startRuntimeEffect. It rejects with SupervisorError. */
const startRuntime = (build: { hash: string; file: string }): Promise<Runtime> => Effect.runPromise(startRuntimeEffect(build));
// Refused activation and supervisor-update attempts back off 1 s → 60 s instead of retrying every tick.
const activationBackoff = createBackoff();
const updateBackoff = createBackoff();
const waitLog = createStateLog();
async function swap(next: Runtime) {
  const previous = active;
  active = next; candidate = undefined;
  if (previous) previousBuild = { hash: previous.hash, file: previous.file };
  buildState = 'ready'; error = null;
  await writeFile(join(stateDir, 'last-good-runtime.json'), JSON.stringify({ hash: next.hash, file: next.file }), { mode: 0o600 });
  if (previous) previous.process.kill(); // Closes old SSE streams; tabs reconnect to the same public URL.
  console.error(`[docs] Activated ${next.hash.slice(0, 12)}`);
}
const activator = createActivator<Runtime>({
  fetchRuntime: async (runtime, path, body) => (await runtimeFetch(runtime, path, body)).json(),
  workspaces: () => registry.workspaces,
  swap,
});
const activationGuards = {
  candidate: () => candidate,
  active: () => active,
  activeRequests: () => activeRequests,
  requestRevision: () => requestRevision,
  registryRevision: () => registryRevision,
  closing: () => closing,
};
/** A new candidate starts a fresh backoff and a fresh waiting log. */
function setCandidate(next: Runtime) {
  candidate?.process.kill(); candidate = next;
  activationBackoff.reset(); waitLog.reset();
}
async function activate() {
  // A failed activation backs off, and the caller sees the failure.
  const outcome = await activator.activate(activationGuards).catch((e: unknown) => { activationBackoff.refuse(); return Promise.reject(e); });
  if (outcome.status === 'waiting') {
    buildState = 'waiting-for-authoring-tasks';
    waitLog.report(`[docs] Replacement runtime waiting for ${outcome.tasks} authoring tasks, ${outcome.drafts} drafts`);
    activationBackoff.refuse();
  } else if (outcome.status === 'aborted') activationBackoff.refuse();
  else if (outcome.status === 'activated') activationBackoff.reset();
}
async function rebuild() {
  if (busy) { queued = true; return; }
  busy = true; buildState = 'building';
  try {
    const build = await Effect.runPromise(buildRuntime);
    if (build.hash === active?.hash) { buildState = 'ready'; error = null; return; }
    const next = await startRuntime(build);
    setCandidate(next);
    // With no runtime serving there is nothing to protect, so the new one serves at once. It scans the registered workspaces by itself.
    if (active) await activate(); else await swap(next);
  } catch (e) { error = String(e); buildState = active ? 'build-failed-serving-previous' : 'failed'; console.error(`[docs] ${error}`); }
  finally { busy = false; if (queued) { queued = false; void rebuild(); } }
}
async function proxyRuntime(request: Request, pathname: string) {
  if (closing) return Response.json({ detail: 'Docs is restarting. Retry shortly.' }, { status: 503 });
  if (!active) return Response.json({ detail: 'Docs is starting.', ...status() }, { status: 503 });
  const runtime = active;
  const url = new URL(request.url);
  const headers = new Headers(request.headers);
  headers.set('authorization', `Bearer ${token}`);
  headers.delete('host'); headers.delete('origin'); headers.delete(UPSTREAM_KEY_HEADER);
  activeRequests++;
  requestRevision++;
  try {
    const response = await fetch(`${runtime.url}${pathname}${url.search}`, { method: request.method, headers, ...(['GET', 'HEAD'].includes(request.method) ? {} : { body: request.body }), signal: request.signal, redirect: 'error' });
    if (pathname === '/rpc' && response.ok) {
      const body = await response.json() as any;
      // A failed registration read or save leaves the registry file as it was and never fails the reply.
      await remember(await registration(runtime, body.structuredContent));
      return Response.json(body, { status: response.status });
    }
    return response;
  } catch (e) { return Response.json({ detail: `Docs runtime unavailable: ${e}` }, { status: 502 }); }
  finally { activeRequests--; }
}
const scanFile = join(stateDir, 'device-discovery.json');
let deviceScan: DeviceScan = emptyDeviceScan();
try {
  const saved = JSON.parse(await readFile(scanFile, 'utf8')) as DeviceScan;
  if (Array.isArray(saved.roots) && Array.isArray(saved.warnings)) deviceScan = saved;
  if (deviceScan.phase === 'scanning') deviceScan.phase = 'interrupted';
} catch { /* A missing scan history starts with discovery on the first home visit. */ }
const scanAbort = new AbortController();
async function registerDevice() {
  if (deviceScan.phase === 'scanning' || closing || !active) return;
  const runtime = active;
  const initialRoots = new Set(registry.projects.map(p => p.docsRoot));
  // Registered whole-folder projects (docsRoot "."): nothing at or below them registers as its own project.
  const corpusRoots = registry.projects.filter(p => p.root === p.docsRoot).map(p => p.docsRoot);
  const scan: DeviceScan = { ...emptyDeviceScan(), phase: 'scanning', roots: deviceSearchRoots(registry.workspaces), startedAt: new Date().toISOString() };
  deviceScan = scan;
  // Keep the same write authority throughout the scan and its registration requests.
  /** Register one candidate workspace the scan found. Promise facade: it rejects with SupervisorError. */
  const register = (workspace: string) => Effect.runPromise(Effect.gen(function* () {
    const discovery = yield* discoverOnEffect(runtime, workspace);
    if (!discovery?.ok) return yield* new SupervisorError({ message: 'Discovery failed' });
    for (const warning of discovery.warnings ?? []) scanWarning(scan, warning);
    // Do not retain every Markdown-only directory as a registered workspace.
    if (discovery.projects.length) yield* attempt(() => remember(discovery));
    scan.added = registry.projects.filter(p => !initialRoots.has(p.docsRoot)).length;
  }));
  activeRequests++;
  requestRevision++;
  try {
    await writeFile(scanFile, JSON.stringify(scan), { mode: 0o600 });
    await scanDevice(scan, register, scanAbort.signal, corpusRoots);
    scan.phase = 'complete';
  } catch (e) { scan.phase = scanAbort.signal.aborted ? 'interrupted' : 'failed'; scanWarning(scan, String(e)); }
  finally {
    scan.finishedAt = new Date().toISOString();
    try { await writeFile(scanFile, JSON.stringify(scan), { mode: 0o600 }); }
    catch (e) { scan.phase = 'failed'; scanWarning(scan, `Could not save scan history: ${e}`); }
    activeRequests--;
  }
}
type SocketData = { url: string; upstream?: WebSocket; pending: (string | Buffer)[] };
const handler = async (request: Request, host: Bun.Server<SocketData>): Promise<Response | undefined> => {
  const url = new URL(request.url);
  const authenticated = request.headers.get('authorization') === `Bearer ${token}`;
  // /health without the bearer token and the upstream key (when set) answers only whether the server runs: no paths, no pid.
  if (url.pathname === '/health' && !(authenticated && hasUpstreamKey(request, upstreamKey))) { const { service, ready, viewer } = status(); return Response.json({ service, ready, viewer }); }
  // The upstream key check runs before the Host check and every other route, the viewer WebSocket upgrade included.
  const refused = upstreamRefusal(request, upstreamKey); if (refused) return refused;
  if (!localBrowserRequest(request)) return new Response('Forbidden origin', { status: 403 });
  if (['/rpc', '/tools', '/health', '/shutdown'].includes(url.pathname) || /^\/projects\/[^/]+\/api\//.test(url.pathname)) {
    if (!authenticated) return new Response('Unauthorized', { status: 401 });
    if (url.pathname === '/health') {
      const runtimeHealth = active ? await (await runtimeFetch(active, '/health')).json() as any : {};
      return Response.json({ ...status(), tasks: runtimeHealth.tasks ?? 0, drafts: runtimeHealth.drafts ?? 0, newestTaskUseMs: runtimeHealth.newestTaskUseMs ?? null, patches: runtimeHealth.patches ?? null, textMeasure: runtimeHealth.textMeasure, activeRequests });
    }
    if (url.pathname === '/shutdown') return Response.json({ stopped: false, reason: 'Managed by the background service; use the background stop command.' }, { status: 409 });
    return proxyRuntime(request, url.pathname);
  }
  if (url.pathname === '/api/status') return Response.json(status(), { headers: { 'cache-control': 'no-store' } });
  if (url.pathname === '/api/projects') return Response.json({ projects: registry.projects }, { headers: { 'cache-control': 'no-store' } });
  if (url.pathname === '/api/discovery') {
    if (request.method === 'GET') return Response.json(deviceScan, { headers: { 'cache-control': 'no-store' } });
    if (request.method !== 'POST') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, POST' } });
    // Browser mutations require an exact Origin; CLI callers use the existing bearer grant.
    if (!authenticated && request.headers.get('origin') !== url.origin) return new Response('Forbidden origin', { status: 403 });
    if (!active || closing) return Response.json({ detail: 'Docs is starting. Retry shortly.' }, { status: 503 });
    void registerDevice();
    return Response.json(deviceScan, { status: 202, headers: { 'cache-control': 'no-store' } });
  }
  if (url.pathname === '/') return new Response(directoryHtml(registry.projects, version), { headers: { 'content-type': 'text/html', 'cache-control': 'no-store' } });
  if (url.pathname.startsWith(DESIGN_SYSTEM_PREFIX)) return designSystemAsset(request);
  const project = projectRoute(url.pathname);
  if (project) {
    if (!registry.projects.some(p => p.id === project.id)) return new Response('Project is not registered.', { status: 404 });
    if (!viewerOn && !project.apiPath) return new Response('Not found', { status: 404 });
    if (project.redirect) return Response.redirect(new URL(project.redirect, url), 307);
    if (project.apiPath) return proxyRuntime(request, project.apiPath);
    if (!viteUrl) return new Response('Viewer is starting.', { status: 503 });
    const response = await fetch(`${viteUrl}/__viewer/`);
    return new Response(await response.text(), { headers: { 'content-type': 'text/html', 'cache-control': 'no-store' } });
  }
  if (url.pathname.startsWith('/__viewer/') || url.pathname.startsWith('/@')) {
    if (!viewerOn) return new Response('Not found', { status: 404 });
    if (!viteUrl) return new Response('Viewer is starting.', { status: 503 });
    if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') {
      const upstream = new URL(url.pathname + url.search, viteUrl); upstream.protocol = 'ws:';
      if (host.upgrade(request, { data: { url: upstream.href, pending: [] } })) return;
      return new Response('Upgrade failed', { status: 400 });
    }
    const response = await fetch(new URL(url.pathname + url.search, viteUrl), { headers: { accept: request.headers.get('accept') ?? '*/*' }, signal: request.signal });
    return new Response(response.body, { status: response.status, headers: response.headers });
  }
  return new Response('Not found', { status: 404 });
};
/** A viewer WebSocket message as the upstream socket sends it: text as is, bytes as a Uint8Array view. */
const frame = (message: string | Buffer): string | Uint8Array<ArrayBuffer> => typeof message === 'string' ? message : new Uint8Array(message);
const socketHandlers = {
  open(ws: Bun.ServerWebSocket<SocketData>) {
    const upstream = new WebSocket(ws.data.url, 'vite-hmr'); ws.data.upstream = upstream;
    upstream.addEventListener('open', () => { for (const message of ws.data.pending) upstream.send(frame(message)); ws.data.pending.length = 0; });
    upstream.addEventListener('message', event => { if (typeof event.data === 'string') ws.send(event.data); });
    upstream.addEventListener('close', () => ws.close());
    upstream.addEventListener('error', () => ws.close());
  },
  message(ws: Bun.ServerWebSocket<SocketData>, message: string | Buffer) { if (ws.data.upstream?.readyState === WebSocket.OPEN) ws.data.upstream.send(frame(message)); else ws.data.pending.push(message); },
  close(ws: Bun.ServerWebSocket<SocketData>) { ws.data.upstream?.close(); },
};
const server = Bun.serve<SocketData>({ hostname: '127.0.0.1', port: config.port, idleTimeout: 120, fetch: handler, websocket: socketHandlers });
let legacy: Bun.Server<SocketData> | undefined;
if (config.legacyPort && config.legacyPort !== server.port) {
  try { legacy = Bun.serve<SocketData>({ hostname: '127.0.0.1', port: config.legacyPort, idleTimeout: 120, fetch: handler, websocket: socketHandlers }); } catch (e) { console.error(`[docs] Legacy bridge endpoint unavailable: ${e}`); }
}
await rebuild();
if (!active) {
  try { const last = await Bun.file(join(stateDir, 'last-good-runtime.json')).json(); active = await startRuntime(last); buildState = 'build-failed-serving-previous'; } catch {}
}
if (!active) { console.error(`No working Docs runtime: ${error}`); process.exit(1); }
/** Start the Vite viewer and wait for its ready line. A viewer not ready in 30 s is killed. */
const startViewerEffect = Effect.gen(function* () {
  const bundledNode = join(dirname(process.execPath), 'node');
  const node = existsSync(bundledNode) ? bundledNode : Bun.which('node');
  if (!node) return yield* new SupervisorError({ message: 'Node is required for the Docs viewer' });
  const entry = join(stateDir, 'viewer-current.mjs');
  yield* attempt(() => copyFile(join(packageRoot, 'src/background/viewer.mjs'), entry));
  const child = Bun.spawn([node, entry], { cwd: config.sourceRoot, env: { ...currentEnv(), CODECAINE_DOCS_SOURCE_ROOT: config.sourceRoot, CODECAINE_DOCS_PUBLIC_PORT: String(server.port) }, stdout: 'pipe', stderr: 'inherit' });
  viewer = child;
  const reader = (child.stdout as ReadableStream<Uint8Array>).getReader();
  const timeout = setTimeout(() => { child.kill(); }, 30000);
  const port = yield* readyPort(reader, () => Promise.resolve('Viewer exited before ready')).pipe(Effect.ensuring(Effect.sync(() => clearTimeout(timeout))));
  viteUrl = `http://127.0.0.1:${port}`;
  drain(reader);
});
/** Promise facade of startViewerEffect. It rejects with SupervisorError. */
const startViewer = () => Effect.runPromise(startViewerEffect);
if (viewerOn) await startViewer();
await writeFile(join(stateDir, 'daemon.json'), JSON.stringify({ url: `http://127.0.0.1:${server.port}`, token, pid: process.pid, packageRoot, startedAt }), { mode: 0o600 });
console.log(JSON.stringify({ ready: true, port: server.port, build: active!.hash }));
// The registry refresh runs after the ready line, so a slow workspace never holds the clients that wait for daemon.json.
void (async () => {
  for (const workspace of registry.workspaces) {
    if (!active || closing) return;
    await remember(await discoverOn(active, workspace).catch(() => undefined));
  }
})();
let debounce: ReturnType<typeof setTimeout>;
const runtimeRoots = ['packages/docs-mcp/src', 'packages/docs-model/src', 'packages/docs-server/src', 'packages/docs-index/src'].map(p => join(config.sourceRoot, p));
runtimeRoots.push(join(coreRoot, 'canvas/packages/canvas/src'), join(coreRoot, 'sequence/packages/sequence/src'), join(coreRoot, 'annotations/src'));
try {
  const { authoringDir } = resolveCanvasAuthoringDir(join(packageRoot, 'src/managed-runtime.ts'));
  if (!runtimeRoots.some(root => authoringDir === root || authoringDir.startsWith(`${root}/`))) runtimeRoots.push(authoringDir);
} catch { /* Handled during buildRuntime if the Canvas package cannot be resolved. */ }
let selfQueued = false;
let selfPending = false;
async function updateSupervisor() {
  if (selfQueued) return; selfQueued = true;
  try {
    if (activeRequests || busy || activator.activating) return;
    if (active) {
      const health = await (await runtimeFetch(active, '/health')).json() as any;
      if (!canActivate(health)) { buildState = 'waiting-for-authoring-tasks'; updateBackoff.refuse(); return; }
    }
    const result = await Bun.build({ entrypoints: [join(packageRoot, 'src/background/supervisor.ts')], target: 'bun', format: 'esm' });
    if (!result.success) { error = result.logs.map(String).join('\n'); buildState = 'build-failed-serving-previous'; selfPending = false; return; }
    // Requests may have started while building. Retry once the authority is idle.
    if (activeRequests) { updateBackoff.refuse(); return; }
    const requests = requestRevision;
    if (active) {
      const health = await (await runtimeFetch(active, '/health')).json() as any;
      if (!canActivate(health)) { updateBackoff.refuse(); return; }
    }
    if (activeRequests || requests !== requestRevision) { updateBackoff.refuse(); return; }
    closing = true;
    const current = join(stateDir, 'background-current.mjs');
    const temporary = current + '.tmp';
    await Bun.write(temporary, result.outputs[0]!);
    if (existsSync(current)) await copyFile(current, join(stateDir, 'background-previous.mjs'));
    await rename(temporary, current);
    buildState = 'restarting-service';
    closing = false;
    await shutdown(75);
  } catch (e) { closing = false; error = String(e); buildState = 'build-failed-serving-previous'; selfPending = false; }
  finally { selfQueued = false; }
}
for (const root of runtimeRoots) if (existsSync(root)) {
  const watcher = watch(root, { recursive: true }, (_, filename) => {
    const file = String(filename ?? '');
    if (!/\.(ts|tsx|json|mjs)$/.test(file) || /(^|\/)(__tests__|__fixtures__)\//.test(file) || /\.test\./.test(file)) return;
    clearTimeout(debounce);
    if (root.endsWith('docs-mcp/src') && file.startsWith('background/')) { selfPending = true; updateBackoff.reset(); }
    debounce = setTimeout(() => { if (selfPending) void updateSupervisor(); else void rebuild(); }, 1000);
  }); watcher.on('error', e => console.error(e)); watchers.push(watcher);
}
const configFiles = [join(coreRoot, 'bun.lock'), join(config.sourceRoot, 'bun.lock'), join(config.sourceRoot, 'package.json'), join(webRoot, 'vite.config.ts')];
for await (const file of new Bun.Glob('packages/*/package.json').scan(config.sourceRoot)) configFiles.push(join(config.sourceRoot, file));
for (const product of ['canvas', 'sequence', 'annotations']) if (existsSync(join(coreRoot, product))) {
  for await (const file of new Bun.Glob('{package.json,packages/*/package.json}').scan(join(coreRoot, product))) configFiles.push(join(coreRoot, product, file));
}
for (const file of configFiles.filter(existsSync)) {
  const watcher = watch(file, () => { selfPending = true; updateBackoff.reset(); clearTimeout(debounce); debounce = setTimeout(() => void updateSupervisor(), 1000); }); watchers.push(watcher);
}
const maintenance = setInterval(() => {
  if (viewer?.exitCode !== null && viewer?.exitCode !== undefined && viteUrl) { viteUrl = ''; void startViewer().catch(e => { error = String(e); }); }
  if (selfPending && updateBackoff.due()) void updateSupervisor();
  if (candidate && activationBackoff.due()) void activate().catch(e => { error = String(e); });
  if (active?.process.exitCode !== null && active?.process.exitCode !== undefined && !busy) {
    const crashed = active;
    active = undefined; busy = true;
    void startRuntime(previousBuild ?? crashed).then(runtime => { active = runtime; buildState = 'recovered-after-runtime-exit'; }).catch(e => { error = String(e); }).finally(() => { busy = false; if (!active) void rebuild(); });
  }
}, 1000);
const logRotation = setInterval(() => void rotateBackgroundLog(), LOG_ROTATE_MS);
async function shutdown(code = 0) {
  if (closing) return; closing = true;
  clearInterval(maintenance); clearInterval(logRotation); clearTimeout(debounce);
  for (const watcher of watchers) watcher.close();
  scanAbort.abort();
  // Let requests that already entered the write authority finish.
  for (let i = 0; activeRequests && i < 100; i++) await Bun.sleep(100);
  viewer?.kill(); active?.process.kill(); candidate?.process.kill();
  server.stop(true); legacy?.stop(true); process.exit(code);
}
process.on('SIGTERM', () => void shutdown()); process.on('SIGINT', () => void shutdown());

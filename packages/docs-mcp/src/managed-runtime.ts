import { createInteractionService } from './service';
import { createRpcRecorder, serveRpc } from './action-record';
import { ledgerStats, textMeasureReady } from '@codecaine-ai/docs-server';
import { loadGuidance } from './guidance';
import { memoryReport, startMemoryLog } from './runtime-health';
import type { DocsProject } from './discovery';
import { handlePdfExport } from '@codecaine-ai/docs-workbench/pdf-export';
import { dirname, join, resolve } from 'node:path';
import { exitOnRootMarkerProblems } from './root-marker';
import { inside } from './paths';
import { Config, Option } from 'effect';
import { readSetting } from './codecaine-env';

// The supervisor passes its env, so the runtime repeats its root marker start check.
exitOnRootMarkerProblems();

// The settings the supervisor passes. A runtime without its private token or its registry does not start.
const setting = (name: string) => Option.getOrUndefined(readSetting(Config.option(Config.String(name))));
const token = setting('CODECAINE_DOCS_RUNTIME_TOKEN');
const registryFile = setting('CODECAINE_DOCS_REGISTRY');
const supervisorPid = process.ppid;
setInterval(() => { try { process.kill(supervisorPid, 0); } catch { process.exit(0); } }, 2000).unref();
if (!token || !registryFile) { console.error(token ? 'Managed runtime requires CODECAINE_DOCS_REGISTRY' : 'Managed runtime requires a private token'); process.exit(1); }
const build = setting('CODECAINE_DOCS_BUILD');
const registry = await Bun.file(registryFile).json() as { workspaces: string[]; projects: DocsProject[] };
// One shared global theme for every project this runtime serves: the
// supervisor passes CODECAINE_DOCS_GLOBAL_THEMES; older supervisors only pass
// the registry, which lives in the state directory, so derive it from there.
const globalThemesRoot = resolve(setting('CODECAINE_DOCS_GLOBAL_THEMES') || join(dirname(registryFile), 'themes'));
// The central code-theme folder sits beside it: <state dir>/code-themes.
const codeThemesRoot = resolve(setting('CODECAINE_DOCS_CODE_THEMES') || join(dirname(registryFile), 'code-themes'));
// Layout lints measure with text-measure's exact HarfBuzz backend: load it before serving (health reports it as textMeasure).
await textMeasureReady();
const service = createInteractionService({ managed: true, watchFs: true, globalThemesRoot, codeThemesRoot, projectIds: new Map(registry.projects.map(p => [p.docsRoot, p.id])), registryFile });
await loadGuidance();
// The scan of the registered workspaces runs after the ready line, so no workspace holds the start. It opens one file watcher
// per docs root: 457 roots took 97 s on 2026-11-26, past the supervisor's 30 s start limit.
let scanning = true;
// The runtime entry stays Promise code: Bun.serve's fetch handler is its boundary, and each request answers with a
// response, a 500 included, never a rejection.
/**
 * The project of a request. While the startup scan runs, a registered project not scanned yet gets the workspaces at or above
 * its root scanned at once. Any of them can be the one that finds it and one can be slow, so the first that finds it answers.
 */
async function projectFor(id: string) {
  const registered = scanning && !service.project(id) ? registry.projects.find(p => p.id === id) : undefined;
  const holders = registered ? registry.workspaces.filter(w => inside(w, registered.root)) : [];
  if (holders.length) await new Promise<void>(done => {
    let pending = holders.length;
    for (const workspace of holders) void service.discover(workspace).catch(() => undefined).then(() => { if (service.project(id) || !--pending) done(); });
  });
  return service.project(id);
}
const record = createRpcRecorder();
const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 120, async fetch(request) {
  if (request.headers.get('authorization') !== `Bearer ${token}`) return new Response('Unauthorized', { status: 401 });
  const url = new URL(request.url);
  try {
    if (url.pathname === '/health') {
      // newestTaskUseMs: ms since the most recent authoring-task call (null without tasks). patches: undo-ledger counts.
      // memory and jscHeapSize: process.memoryUsage() and JavaScriptCore's heap size in bytes (runtime-health.ts).
      const stats: ReturnType<typeof service.stats> & { newestTaskUseMs?: number | null } = service.stats();
      return Response.json({ service: 'codecaine-docs-runtime', build, ...stats, newestTaskUseMs: stats.newestTaskUseMs ?? null, patches: ledgerStats(), ...memoryReport() });
    }
    if (url.pathname === '/tools') return Response.json({ tools: service.listTools() });
    // The supervisor registers the complete discovery of a workspace after docs_capabilities, whose reply pages only project ids and names.
    if (url.pathname === '/discovery' && request.method === 'POST') {
      const discovery = await service.discover((await request.json() as { workspace: string }).workspace);
      return Response.json({ ok: true, workspace: discovery.workspace, projects: discovery.projects, warnings: discovery.warnings });
    }
    if (url.pathname === '/rpc' && request.method === 'POST') {
      const body = await request.json() as any;
      return Response.json(await serveRpc(service, record, body));
    }
    const match = url.pathname.match(/^\/projects\/([^/]+)\/api(?:\/|$)/);
    if (match) {
      const project = await projectFor(match[1]!);
      // A write to a project the last scan closed (its root marker is gone or changed) gets the service's 503.
      if (!project && !['GET', 'HEAD', 'OPTIONS'].includes(request.method)) return service.uiRequest(match[1]!, request);
      if (!project) return Response.json({ detail: 'Unknown project; register its workspace first.' }, { status: 404 });
      if (url.pathname.endsWith('/api/export-pdf')) return handlePdfExport(request);
      if (url.pathname.endsWith('/api/serve-config')) return Response.json({ themeLocked: false, globalTheme: true });
      return service.uiRequest(match[1]!, request);
    }
    return new Response('Not found', { status: 404 });
  } catch (error) { return Response.json({ detail: String(error) }, { status: 500 }); }
} });
console.log(JSON.stringify({ ready: true, port: server.port }));
void (async () => {
  for (const workspace of registry.workspaces) {
    try { await service.discover(workspace); } catch (error) { console.error(`Unavailable workspace ${workspace}: ${error}`); }
  }
  scanning = false;
})();
// One memory line every 10 minutes in the supervisor's background.log.
startMemoryLog();
process.on('SIGTERM', () => { service.close(); server.stop(true); process.exit(0); });

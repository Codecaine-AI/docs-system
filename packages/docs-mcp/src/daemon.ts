import { randomBytes } from 'node:crypto';
import { Config, Console, Data, Effect } from 'effect';
import { createRpcRecorder, serveRpc } from './action-record';
import { createInteractionService } from './service';
import { textMeasureReady } from '@codecaine-ai/docs-server';
import { PACKAGE_ROOT, writeDaemonState, implementationFingerprint, stateDirectory } from './lifecycle';
import { join } from 'node:path';
import { readSetting } from './codecaine-env';
import { exitOnRootMarkerProblems } from './root-marker';
import { unlink, mkdir, open, readFile } from 'node:fs/promises';

/** The daemon did not start: another one owns the state directory, or a start step failed. */
export class DaemonStartFailed extends Data.TaggedError('DaemonStartFailed')<{ readonly message: string }> {}

/** daemon.lock exists. */
class LockExists extends Data.TaggedError('LockExists') {}

const attempt = <A>(run: () => Promise<A>) =>
 Effect.tryPromise({ try: run, catch: (cause) => new DaemonStartFailed({ message: cause instanceof Error ? cause.message : String(cause) }) });

/** Open daemon.lock exclusively. */
const openLock = (lockPath: string) => Effect.tryPromise({
 try: () => open(lockPath, 'wx', 0o600),
 catch: (cause) => (cause as { code?: unknown })?.code === 'EEXIST' ? new LockExists() : new DaemonStartFailed({ message: cause instanceof Error ? cause.message : String(cause) }),
});

/** True unless no process has this pid. */
function ownerAlive(pid: number): boolean {
 try { process.kill(pid, 0); return true; } catch (error) { return (error as { code?: unknown })?.code !== 'ESRCH'; }
}

/** Take daemon.lock. A lock whose owner process is gone is taken over; a live owner fails the start. */
const takeLock = (lockPath: string) => openLock(lockPath).pipe(Effect.catchTag('LockExists', () => Effect.gen(function* () {
 const owner = Number(yield* attempt(() => readFile(lockPath, 'utf8')).pipe(Effect.orElseSucceed(() => '')));
 if (!owner) return yield* new DaemonStartFailed({ message: 'Docs service is starting; retry shortly.' });
 if (ownerAlive(owner)) return yield* new DaemonStartFailed({ message: 'A Docs service already owns this state directory. Use start or mcp to connect.' });
 yield* attempt(() => unlink(lockPath));
 return yield* openLock(lockPath).pipe(Effect.catchTag('LockExists', () => Effect.fail(new DaemonStartFailed({ message: 'Docs service is starting; retry shortly.' }))));
})));

/** Start the local docs service. It resolves once the server listens; the server then serves until /shutdown or a signal. */
export const runDaemon = Effect.fn('docs.daemon')(function* () {
 // The root marker start check runs before the lock and every file write (root-marker.ts).
 exitOnRootMarkerProblems();
 yield* attempt(() => mkdir(stateDirectory(), { recursive: true, mode: 0o700 }));
 const lockPath = join(stateDirectory(), 'daemon.lock');
 const lock = yield* takeLock(lockPath);
 yield* attempt(() => lock.writeFile(String(process.pid)));
 // Layout lints measure with text-measure's exact HarfBuzz backend: load it before serving (health reports it as textMeasure).
 yield* attempt(() => textMeasureReady());
 const globalThemesRoot = readSetting(Config.String('CODECAINE_DOCS_GLOBAL_THEMES').pipe(Config.withDefault(join(stateDirectory(), 'themes'))));
 const codeThemesRoot = readSetting(Config.String('CODECAINE_DOCS_CODE_THEMES').pipe(Config.withDefault(join(stateDirectory(), 'code-themes'))));
 const service = createInteractionService({ globalThemesRoot, codeThemesRoot }); const token = randomBytes(32).toString('hex'); const fingerprint = yield* attempt(() => implementationFingerprint());
 const startedAt = new Date().toISOString(); const record = createRpcRecorder();
 const server = Bun.serve({ hostname: '127.0.0.1', port: 0, idleTimeout: 120, async fetch(request) {
  const url = new URL(request.url);
  if (url.hostname !== '127.0.0.1' || (request.headers.get('origin') && request.headers.get('origin') !== url.origin)) return new Response('Forbidden origin', { status: 403 });
  if (request.headers.get('authorization') !== `Bearer ${token}`) return new Response('Unauthorized', { status: 401 });
  try {
   if (url.pathname === '/health') return Response.json({ service: 'codecaine-docs', pid: process.pid, startedAt, packageRoot: PACKAGE_ROOT, fingerprint, ...service.stats() });
   if (url.pathname === '/shutdown' && request.method === 'POST') { setTimeout(() => { void shutdown(); }, 100); return Response.json({ stopped: true }); }
   if (url.pathname === '/tools') return Response.json({ tools: service.listTools() });
   if (url.pathname === '/rpc' && request.method === 'POST') {
    const body = await request.json() as any; if (typeof body.workspace !== 'string' || typeof body.name !== 'string') return Response.json({ error: 'workspace and name required' }, { status: 400 });
    return Response.json(await serveRpc(service, record, body));
   }
   const match = url.pathname.match(/^\/projects\/([^/]+)\/api(?:\/|$)/);
   if (match?.[1]) return service.uiRequest(match[1], request);
   return new Response('Not found', { status: 404 });
  } catch (error) { return Response.json({ error: error instanceof Error ? error.message : String(error) }, { status: 500 }); }
 } });
 yield* writeDaemonState({ url: `http://127.0.0.1:${server.port}`, token, pid: process.pid, packageRoot: PACKAGE_ROOT, startedAt });
 yield* Console.error(`Docs System service listening at http://127.0.0.1:${server.port}`);
 async function shutdown() { server.stop(true); await unlink(join(stateDirectory(), 'daemon.json')).catch(() => {}); await lock.close(); await unlink(lockPath).catch(() => {}); process.exit(0); }
 process.on('SIGTERM', () => void shutdown()); process.on('SIGINT', () => void shutdown());
 return server;
});

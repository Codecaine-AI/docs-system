import { mkdir, readFile, writeFile, chmod, open, unlink, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import { Config, Data, Effect, Schema } from 'effect';
import { readSetting } from './codecaine-env';
import { endpoint, isHybrid, loadRemoteSettings, type RemoteSettings } from './remote';

export const PACKAGE_ROOT = readSetting(Config.String('CODECAINE_DOCS_PACKAGE_ROOT').pipe(Config.withDefault(resolve(import.meta.dir, '..'))));
export const CLI_PATH = join(PACKAGE_ROOT, 'src/cli.ts');
export const stateDirectory = () => readSetting(Config.String('CODECAINE_DOCS_STATE_DIR').pipe(Config.withDefault(join(homedir(), '.local', 'state', 'codecaine-docs'))));
export interface DaemonState { url: string; token: string; pid: number; packageRoot: string; startedAt: string; remote?: true }

/** daemon.json, as the daemon writes it. */
const DaemonStateJson = Schema.fromJsonString(Schema.Struct({
 url: Schema.String, token: Schema.String, pid: Schema.Number, packageRoot: Schema.String, startedAt: Schema.String,
 remote: Schema.optionalKey(Schema.Literal(true)),
}));

/** The docs server of a call is not available: it did not start, another checkout owns it, or the remote server is down. */
export class DaemonUnavailable extends Data.TaggedError('DaemonUnavailable')<{ readonly message: string }> {}

/** Another process holds the startup lock. */
class LockBusy extends Data.TaggedError('LockBusy') {}

const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
/** One file or network step of this module. Its failure keeps the message of what failed. */
const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new DaemonUnavailable({ message: messageOf(cause) }) });

/** The remote docs server of CODECAINE_DOCS_REMOTE_URL as a daemon state, or null when remote mode is off. */
export function remoteState(settings: RemoteSettings | null): DaemonState | null {
 if (!settings) return null;
 return { url: settings.url, token: settings.token ?? '', pid: 0, packageRoot: '', startedAt: '', remote: true };
}
const authorization = (state: DaemonState): Record<string, string> => state.token ? { Authorization: `Bearer ${state.token}` } : {};

/** Remote mode checks /health of the remote server only. It never starts, restarts or kicks a local daemon, so an outage is a tool error. */
export const ensureRemote = Effect.fn('lifecycle.ensureRemote')(function* (state: DaemonState) {
 const detail = yield* attempt(() => Bun.fetch(endpoint(state.url, '/health'), { headers: authorization(state), signal: AbortSignal.timeout(5000) })).pipe(
  Effect.flatMap((response) => attempt(() => response.json()).pipe(
   Effect.orElseSucceed(() => ({})),
   Effect.map((body: any) => response.ok && body.service === 'codecaine-docs' ? undefined : `status ${response.status}`),
  )),
  Effect.catchTag('DaemonUnavailable', (error) => Effect.succeed(error.message)),
 );
 if (detail === undefined) return state;
 return yield* new DaemonUnavailable({ message: `The remote docs server at ${state.url} is not available (${detail}). Remote mode starts no local docs server; retry when the server is back.` });
});

/** daemon.json of the state directory, or null when it is missing or not a daemon state. */
export const readDaemonState: Effect.Effect<DaemonState | null> = Effect.suspend(() => attempt(() => readFile(join(stateDirectory(), 'daemon.json'), 'utf8'))).pipe(
 Effect.flatMap((text) => Schema.decodeUnknownEffect(DaemonStateJson)(text)),
 Effect.map((state): DaemonState => ({ ...state })),
 Effect.orElseSucceed(() => null),
);

export const writeDaemonState = Effect.fn('lifecycle.writeDaemonState')(function* (state: DaemonState) {
 yield* attempt(() => mkdir(stateDirectory(), { recursive: true, mode: 0o700 }));
 yield* attempt(() => writeFile(join(stateDirectory(), 'daemon.json'), JSON.stringify(state, null, 2) + '\n', { mode: 0o600 }));
 yield* attempt(() => chmod(join(stateDirectory(), 'daemon.json'), 0o600));
});

/** One request to the server of `state` with its bearer token. A local server must be the current daemon on 127.0.0.1. */
export const daemonRequest = Effect.fn('lifecycle.daemonRequest')(function* (state: DaemonState, pathname: string, init: RequestInit & { headers?: Record<string, string> }) {
 let target = state;
 if (!target.remote) {
  const current = yield* readDaemonState;
  if (current && current.packageRoot === target.packageRoot) target = current;
  const url = new URL(target.url);
  if (url.hostname !== '127.0.0.1' || url.protocol !== 'http:') return yield* new DaemonUnavailable({ message: 'Invalid local service address' });
 }
 const headers = { ...authorization(target), ...init.headers };
 return yield* attempt(() => Bun.fetch(endpoint(target.url, pathname), { ...init, headers }));
});

/** A GET, or a JSON POST of `body`, to the server of `state`. */
export const daemonFetch = (state: DaemonState, pathname: string, body?: unknown) =>
 daemonRequest(state, pathname, { method: body === undefined ? 'GET' : 'POST', headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

/** The body of a response as JSON. */
export const responseJson = (response: Response) => attempt(() => response.json() as Promise<any>);

export const daemonHealthy = (state: DaemonState | null): Effect.Effect<boolean> => {
 if (!state) return Effect.succeed(false);
 return attempt(() => Bun.fetch(`${state.url}/health`, { headers: { Authorization: `Bearer ${state.token}` }, signal: AbortSignal.timeout(1000) })).pipe(
  Effect.flatMap((response) => responseJson(response).pipe(Effect.map((body) => response.ok && body.service === 'codecaine-docs' && body.pid === state.pid))),
  Effect.orElseSucceed(() => false),
 );
};

const OTHER_OWNER = 'Another checkout owns the Docs service. Stop it before switching.';
/** The healthy daemon of this checkout, or undefined when none is healthy. A healthy daemon of another checkout fails. */
const healthyOwnDaemon = Effect.gen(function* () {
 const state = yield* readDaemonState;
 if (!state || !(yield* daemonHealthy(state))) return undefined;
 if (state.packageRoot !== PACKAGE_ROOT) return yield* new DaemonUnavailable({ message: OTHER_OWNER });
 return state;
});

/** Poll every 100 ms, up to 100 times, for a healthy daemon of this checkout. */
const awaitHealthy = Effect.gen(function* () {
 for (let n = 0; n < 100; n++) {
  yield* Effect.sleep(100);
  const state = yield* healthyOwnDaemon;
  if (state) return state;
 }
 return undefined;
});

/** Start the daemon under the startup lock, unless another process started it first. */
const startUnderLock = (lock: string) => Effect.gen(function* () {
 const running = yield* healthyOwnDaemon;
 if (running) return running;
 const log = yield* attempt(() => open(join(stateDirectory(), 'service.log'), 'a', 0o600));
 yield* Effect.sync(() => spawn(process.execPath, [CLI_PATH, 'daemon'], { cwd: PACKAGE_ROOT, detached: true, stdio: ['ignore', log.fd, log.fd] }).unref());
 yield* attempt(() => log.close());
 const started = yield* awaitHealthy;
 if (started) return started;
 return yield* new DaemonUnavailable({ message: `Docs service did not start. Inspect ${join(stateDirectory(), 'service.log')}` });
}).pipe(Effect.ensuring(attempt(() => unlink(lock)).pipe(Effect.ignore)));

/** The installed background service on macOS: kick it, or bootstrap its plist, then wait for it. */
const startBackground = Effect.gen(function* () {
 const uid = process.getuid?.() ?? 0;
 const kick = Bun.spawn(['launchctl', 'kickstart', `gui/${uid}/ai.codecaine.docs`], { stdout: 'ignore', stderr: 'ignore' });
 if ((yield* attempt(() => kick.exited)) !== 0) {
  const start = Bun.spawn(['launchctl', 'bootstrap', `gui/${uid}`, join(homedir(), 'Library/LaunchAgents/ai.codecaine.docs.plist')], { stdout: 'ignore', stderr: 'ignore' });
  if ((yield* attempt(() => start.exited)) !== 0) return yield* new DaemonUnavailable({ message: 'The installed Docs background service could not start. Inspect its background.log.' });
 }
 for (let i = 0; i < 100; i++) {
  yield* Effect.sleep(100);
  const state = yield* readDaemonState;
  if (state && (yield* daemonHealthy(state))) return state;
 }
 return yield* new DaemonUnavailable({ message: 'Docs background service is starting. Inspect its background.log if it does not become ready.' });
});

export const ensureDaemon = Effect.fn('lifecycle.ensureDaemon')(function* () {
 // Remote mode with no remote project list sends every call to the remote server, so no caller may start a local daemon.
 const settings = yield* loadRemoteSettings().pipe(Effect.mapError((error) => new DaemonUnavailable({ message: error.message })));
 const remote = remoteState(settings);
 if (remote && !isHybrid(settings)) return yield* ensureRemote(remote);
 const state = yield* readDaemonState;
 if (state && (yield* daemonHealthy(state))) {
  if (state.packageRoot !== PACKAGE_ROOT) return yield* new DaemonUnavailable({ message: 'Another Docs System checkout owns the service. Run its stop command before switching installations.' });
  return state;
 }
 if (process.platform === 'darwin' && (yield* attempt(() => Bun.file(join(stateDirectory(), 'background.json')).exists()))) return yield* startBackground;
 yield* attempt(() => mkdir(stateDirectory(), { recursive: true, mode: 0o700 }));
 const lock = join(stateDirectory(), 'startup.lock');
 for (let tries = 0; tries < 100; tries++) {
  const handle = yield* Effect.tryPromise({
   try: () => open(lock, 'wx', 0o600),
   catch: (cause) => (cause as { code?: unknown })?.code === 'EEXIST' ? new LockBusy() : new DaemonUnavailable({ message: messageOf(cause) }),
  }).pipe(Effect.catchTag('LockBusy', () => Effect.succeed(undefined)));
  if (handle) return yield* startUnderLock(lock).pipe(Effect.ensuring(attempt(() => handle.close()).pipe(Effect.ignore)));
  // Another process is starting the daemon: use it once healthy, and break a lock older than 30 s.
  const running = yield* healthyOwnDaemon;
  if (running) return running;
  const changed = yield* attempt(() => stat(lock)).pipe(Effect.map((info) => info.mtimeMs), Effect.orElseSucceed(() => Date.now()));
  if (Date.now() - changed > 30000) yield* attempt(() => unlink(lock)).pipe(Effect.ignore);
  yield* Effect.sleep(100);
 }
 return yield* new DaemonUnavailable({ message: 'Timed out waiting for Docs service startup' });
});

/** The server of one route: the remote server (health-checked, never started) or the local daemon. */
export const routeState = (remote: boolean): Effect.Effect<DaemonState, DaemonUnavailable> => remote
 ? loadRemoteSettings().pipe(
  Effect.mapError((error) => new DaemonUnavailable({ message: error.message })),
  Effect.flatMap((settings) => {
   const state = remoteState(settings);
   return state ? ensureRemote(state) : Effect.fail(new DaemonUnavailable({ message: 'Remote mode is off: CODECAINE_DOCS_REMOTE_URL is not set.' }));
  }),
 )
 : ensureDaemon();

export const stopDaemon = Effect.gen(function* () {
 const state = yield* readDaemonState;
 if (!state || !(yield* daemonHealthy(state))) return { stopped: false, reason: 'not running' };
 const response = yield* daemonFetch(state, '/shutdown', {});
 return yield* responseJson(response);
});

/** The fingerprint of this checkout's runtime files (snapshot.ts runtimeHash). */
export async function implementationFingerprint() {
 const { runtimeHash } = await import('./snapshot');
 return runtimeHash();
}

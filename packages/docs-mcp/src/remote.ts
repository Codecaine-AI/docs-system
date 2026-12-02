// Remote mode: the docs tools call a docs server on another machine and never start a local one for it.
// Every setting is unset by default, and then the tools use the local daemon as before.
import { Config, Data, Effect, Option } from 'effect';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { settingsProvider, type Env } from './codecaine-env';
import { inside } from './paths';

export interface RemoteSettings {
 /** CODECAINE_DOCS_REMOTE_URL: the base URL of the remote docs server. A base path is kept. */
 url: string;
 /** CODECAINE_DOCS_REMOTE_TOKEN_FILE: a file that holds the bearer token to send. Unset: send none (a gateway adds it). */
 token?: string;
 /** CODECAINE_DOCS_REMOTE_PATH_MAP: local=remote prefix pairs, separated by the path list delimiter (":" on macOS and Linux). */
 pathMap: [local: string, remote: string][];
 /** CODECAINE_DOCS_REMOTE_WORKSPACE: the remote workspace of a call with no mapped path. */
 workspace?: string;
 /**
  * CODECAINE_DOCS_REMOTE_PROJECTS: project ids that use the remote route (hybrid mode). Empty: every call uses it.
  * The word `central` in the list is no id: it sets `central`, and the ids that follow it are an override that routes
  * remote even when the central server does not list them.
  */
 projects: string[];
 /** `central` in CODECAINE_DOCS_REMOTE_PROJECTS: hybrid mode, with each project the central server lists (centralProjects). */
 central: boolean;
}

/** The word in CODECAINE_DOCS_REMOTE_PROJECTS that asks the central server for its projects at call time. */
const CENTRAL_WORD = 'central';

/** Hybrid mode: a remote project list, or `central`. Off: every call is remote. */
export const isHybrid = (settings: RemoteSettings | null) => !!settings && (settings.projects.length > 0 || settings.central);

const list = (value: string | undefined) => (value ?? '').split(delimiter).map(s => s.trim()).filter(Boolean);

/**
 * A remote setting that is set but not valid. The message names the setting.
 * @public It is in the error type of serveStdio (mcp.ts), so the declaration output must name it.
 */
export class RemoteSettingsInvalid extends Data.TaggedError('RemoteSettingsInvalid')<{ readonly message: string }> {}

const setting = (name: string) => Config.option(Config.String(name)).pipe(Config.map(Option.getOrUndefined));
/** The remote mode variables, each unset by default. */
const RemoteVariables = Config.all({
 url: setting('CODECAINE_DOCS_REMOTE_URL'),
 tokenFile: setting('CODECAINE_DOCS_REMOTE_TOKEN_FILE'),
 pathMap: setting('CODECAINE_DOCS_REMOTE_PATH_MAP'),
 workspace: setting('CODECAINE_DOCS_REMOTE_WORKSPACE'),
 projects: setting('CODECAINE_DOCS_REMOTE_PROJECTS'),
});

/** The remote settings of env (default: the process environment, then the env file), or null when CODECAINE_DOCS_REMOTE_URL is unset. */
export const loadRemoteSettings = Effect.fn('remote.settings')(function* (env?: Env) {
 const vars = yield* RemoteVariables.parse(settingsProvider(env)).pipe(Effect.orDie);
 const raw = vars.url?.trim();
 if (!raw) return null;
 const url = yield* Effect.try({ try: () => new URL(raw), catch: (cause) => new RemoteSettingsInvalid({ message: cause instanceof Error ? cause.message : String(cause) }) });
 if (url.protocol !== 'https:' && url.protocol !== 'http:') return yield* new RemoteSettingsInvalid({ message: 'CODECAINE_DOCS_REMOTE_URL must be an http or https URL' });
 let token: string | undefined;
 if (vars.tokenFile) {
  const file = vars.tokenFile;
  token = (yield* Effect.try({ try: () => readFileSync(file, 'utf8'), catch: (cause) => new RemoteSettingsInvalid({ message: cause instanceof Error ? cause.message : String(cause) }) })).trim();
  if (!token) return yield* new RemoteSettingsInvalid({ message: 'CODECAINE_DOCS_REMOTE_TOKEN_FILE names an empty file' });
 }
 const pathMap: [string, string][] = [];
 for (const pair of list(vars.pathMap)) {
  const at = pair.indexOf('=');
  const local = pair.slice(0, at), remote = pair.slice(at + 1);
  if (at < 1 || !isAbsolute(local) || !isAbsolute(remote)) return yield* new RemoteSettingsInvalid({ message: `CODECAINE_DOCS_REMOTE_PATH_MAP entry "${pair}" must be /local/path=/remote/path` });
  pathMap.push([resolve(local), resolve(remote)]);
 }
 const workspace = vars.workspace?.trim() || undefined;
 if (workspace && !isAbsolute(workspace)) return yield* new RemoteSettingsInvalid({ message: 'CODECAINE_DOCS_REMOTE_WORKSPACE must be an absolute path' });
 const named = list(vars.projects?.replaceAll(',', delimiter));
 const projects = named.filter(id => id !== CENTRAL_WORD);
 const settings: RemoteSettings = { url: url.href, pathMap, projects, central: projects.length < named.length };
 if (token !== undefined) settings.token = token;
 if (workspace) settings.workspace = resolve(workspace);
 return settings;
});

/** Sync facade of loadRemoteSettings, read at call time. It throws RemoteSettingsInvalid. */
export const remoteSettings = (env?: Env): RemoteSettings | null => Effect.runSync(loadRemoteSettings(env));

/** How long a central project list counts before a call that needs it asks again. A failed ask counts as long. */
export const CENTRAL_PROJECTS_TTL_MS = 60_000;
/** How long one docs_capabilities page of a central ask can take. A live page takes about 2 s. */
const CENTRAL_PAGE_TIMEOUT_MS = 5_000;
/** The most docs_capabilities pages one ask reads, so a server that repeats a cursor cannot loop the client. */
const CENTRAL_MAX_PAGES = 50;

/** One central ask did not return a project list. The lookup keeps its last good list. */
class CentralAskFailed extends Data.TaggedError('CentralAskFailed')<{ readonly reason: string }> {}

/** `failed`: the last ask failed, and `ids` is the last good list (or none). */
type CentralCache = { at: number; url: string; ids: string[]; failed?: true };

/** The remote workspace of a central ask: CODECAINE_DOCS_REMOTE_WORKSPACE, else the first remote path of the path map. */
const centralWorkspace = (settings: RemoteSettings) => settings.workspace ?? settings.pathMap[0]?.[1];

/**
 * The project ids of the central server, so a new corpus on it routes remote with no hand list. It asks the central
 * server's docs_capabilities through POST /rpc (the one path a gateway passes for tool calls), on the remote workspace,
 * with the bridge's bearer token, and reads every page until next_cursor is null.
 * A list is kept for CENTRAL_PROJECTS_TTL_MS in memory, and in `file` when given (the CLI runs one process per call).
 * Each page has its own timeout. A failed ask is kept as long, so a hung server costs one timeout per TTL: it keeps the last good list, else gives
 * none, and those calls stay local.
 */
export function centralProjects(settings: RemoteSettings, options: { file?: string; fetch?: typeof fetch; now?: () => number } = {}) {
 const now = options.now ?? Date.now, get = options.fetch ?? fetch;
 let cache: CentralCache | undefined;
 if (options.file) {
  try {
   const saved = JSON.parse(readFileSync(options.file, 'utf8')) as CentralCache;
   if (saved.url === settings.url && Array.isArray(saved.ids) && typeof saved.at === 'number') cache = { at: saved.at, url: saved.url, ids: saved.ids.filter(id => typeof id === 'string'), ...(saved.failed ? { failed: true as const } : {}) };
  } catch {}
 }
 const keep = (next: CentralCache) => {
  cache = next;
  if (!options.file) return;
  try { mkdirSync(dirname(options.file), { recursive: true, mode: 0o700 }); writeFileSync(options.file, JSON.stringify(next), { mode: 0o600 }); } catch {}
 };
 const page = (workspace: string, cursor: string | undefined) => Effect.gen(function* () {
  const response = yield* Effect.tryPromise({
   try: () => get(endpoint(settings.url, '/rpc'), {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(settings.token ? { authorization: `Bearer ${settings.token}` } : {}) },
    body: JSON.stringify({ workspace, name: 'docs_capabilities', arguments: cursor === undefined ? {} : { cursor } }),
    signal: AbortSignal.timeout(CENTRAL_PAGE_TIMEOUT_MS),
   }),
   catch: (cause) => new CentralAskFailed({ reason: String(cause) }),
  });
  if (!response.ok) return yield* new CentralAskFailed({ reason: `HTTP ${response.status}` });
  const body = yield* Effect.tryPromise({
   try: () => response.json() as Promise<{ isError?: boolean; structuredContent?: { projects?: { id?: unknown }[]; next_cursor?: unknown } }>,
   catch: (cause) => new CentralAskFailed({ reason: String(cause) }),
  });
  const data = body.structuredContent;
  if (body.isError || !Array.isArray(data?.projects)) return yield* new CentralAskFailed({ reason: 'no projects list' });
  return { ids: data.projects.map(p => p?.id).filter((id): id is string => typeof id === 'string'), next: typeof data.next_cursor === 'string' ? data.next_cursor : undefined };
 });
 let pending: Promise<string[]> | undefined;
 /** Read every page. Any failure keeps the last good list, marked failed, so it counts as long as a good one. */
 const ask = Effect.gen(function* () {
  const workspace = centralWorkspace(settings);
  if (!workspace) return yield* new CentralAskFailed({ reason: 'no remote workspace' });
  const ids: string[] = [];
  let cursor: string | undefined;
  for (let pages = 0; ; pages++) {
   if (pages === CENTRAL_MAX_PAGES) return yield* new CentralAskFailed({ reason: 'too many pages' });
   const result = yield* page(workspace, cursor);
   ids.push(...result.ids);
   if (result.next === undefined) break;
   cursor = result.next;
  }
  keep({ at: now(), url: settings.url, ids: [...new Set(ids)] });
 }).pipe(
  Effect.catchTag('CentralAskFailed', () => Effect.sync(() => keep({ at: now(), url: settings.url, ids: cache?.ids ?? [], failed: true }))),
  Effect.map(() => cache?.ids ?? []),
 );
 return (): Promise<string[]> => {
  if (cache && now() - cache.at < CENTRAL_PROJECTS_TTL_MS) return Promise.resolve(cache.ids);
  pending ??= Effect.runPromise(ask).finally(() => { pending = undefined; });
  return pending;
 };
}

/**
 * The settings one call routes by. With `central`, a call that names a project the list does not have asks the
 * central server (through `lookup`, cached), and a project it lists joins the list. Every other call routes as is.
 * It stays async: it only awaits the lookup Promise, which never rejects.
 */
export async function settingsForCall(settings: RemoteSettings | null, args: Record<string, unknown>, lookup?: () => Promise<string[]>): Promise<RemoteSettings | null> {
 if (!settings?.central || !lookup || typeof args.project !== 'string' || settings.projects.includes(args.project)) return settings;
 const ids = await lookup();
 return ids.includes(args.project) ? { ...settings, projects: [...settings.projects, args.project] } : settings;
}

/** An endpoint below a base URL, keeping the base path: https://host/docs + /rpc is https://host/docs/rpc. */
export function endpoint(base: string, pathname: string): URL {
 const url = new URL(base);
 if (!url.pathname.endsWith('/')) url.pathname += '/';
 return new URL(pathname.replace(/^\/+/, ''), url);
}

/** The remote path of a local path under a mapped prefix (the longest prefix wins), or undefined. */
export function mapPath(settings: RemoteSettings, path: string): string | undefined {
 const absolute = resolve(path);
 const match = settings.pathMap.filter(([local]) => inside(local, absolute)).sort((a, b) => b[0].length - a[0].length)[0];
 return match ? join(match[1], relative(match[0], absolute)) : undefined;
}

export type Route = { remote: boolean; workspace: string };

/** A Codebase id: an ent_ id, which only the knowledge base on the central server maps to its docs folder. */
const isCodebaseId = (value: unknown) => typeof value === 'string' && /^ent_[A-Za-z0-9]+$/.test(value);

/** A workspace that routes remote: its mapped path, or itself when it is already a remote path. */
function remoteWorkspace(settings: RemoteSettings, workspace: string): string | undefined {
 const mapped = mapPath(settings, workspace);
 if (mapped) return mapped;
 const remotePath = settings.pathMap.some(([, remote]) => inside(remote, workspace)) || (settings.workspace !== undefined && inside(settings.workspace, workspace));
 return remotePath ? workspace : undefined;
}

/**
 * The route of one call. `workspace` is the current workspace, `localWorkspace` the client's own one (default: the same).
 * - A call with a remembered task route follows its task.
 * - In hybrid mode, a call that names a Codebase ent_ id (the docs_capabilities codebase argument) goes remote: the
 *   central server holds the knowledge base, whose Codebase entity files map the id to its docs folder.
 * - A named workspace (the docs_capabilities argument) routes by that path.
 * - In hybrid mode (a remote project list, or `central`), a call that names a listed project goes remote, a call that
 *   names another project stays local on the local workspace, and a call with no project routes by the current
 *   workspace. With `central`, the caller adds the central server's projects first (settingsForCall).
 * - With no remote project list, every call is remote.
 * A remote call sends a mapped path, a remote path, or the default remote workspace.
 */
export function routeCall(settings: RemoteSettings | null, workspace: string, args: Record<string, unknown> = {}, options: { localWorkspace?: string | undefined; known?: Route | undefined } = {}): Route {
 const current = resolve(workspace), local = resolve(options.localWorkspace ?? workspace);
 if (!settings) return { remote: false, workspace: current };
 if (options.known) return options.known;
 const hybrid = isHybrid(settings);
 if (hybrid && isCodebaseId(args.codebase)) {
  const named = typeof args.workspace === 'string' ? remoteWorkspace(settings, resolve(args.workspace)) : undefined;
  return { remote: true, workspace: named ?? settings.workspace ?? remoteWorkspace(settings, current) ?? current };
 }
 if (typeof args.workspace === 'string') {
  const named = resolve(args.workspace);
  const remote = remoteWorkspace(settings, named);
  if (remote) return { remote: true, workspace: remote };
  return hybrid ? { remote: false, workspace: named } : { remote: true, workspace: settings.workspace ?? named };
 }
 const routed = remoteWorkspace(settings, current);
 if (hybrid && typeof args.project === 'string') {
  if (!settings.projects.includes(args.project)) return { remote: false, workspace: local };
  return { remote: true, workspace: routed ?? settings.workspace ?? current };
 }
 if (routed) return { remote: true, workspace: routed };
 return hybrid ? { remote: false, workspace: current } : { remote: true, workspace: settings.workspace ?? current };
}

/**
 * The route a call follows from an earlier docs_capabilities lookup, or undefined. A docs_capabilities page that
 * names only a cursor belongs to the page set of the last first page, so it goes to the same server: a Codebase id
 * lookup that went remote from an unmapped local workspace keeps its later pages there.
 */
export function capabilitiesPageRoute(name: string, args: Record<string, unknown>, lastFirstPage: Route | undefined): Route | undefined {
 if (name !== 'docs_capabilities' || args.cursor === undefined) return undefined;
 if (args.codebase !== undefined || args.workspace !== undefined) return undefined;
 return lastFirstPage;
}

/** The arguments of a call: a docs_capabilities workspace goes as its routed path, and the docs_begin project hint stays on the client. */
export function routedArguments(name: string, route: Route, args: Record<string, unknown>): Record<string, unknown> {
 let out = args;
 if (typeof out.workspace === 'string') out = { ...out, workspace: route.workspace };
 if (name === 'docs_begin' && 'project' in out) { const { project: _hint, ...rest } = out; out = rest; }
 return out;
}

/** Result fields that name a file on the server that answered. A client on another machine cannot open them. */
const SERVER_FILE_FIELDS = ['svg_path'];

/**
 * A tool reply as a client sees it. A reply from the remote server drops the fields that name a server file,
 * and keeps its image content. A local reply stays as it is.
 */
export function clientReply<T>(result: T, route: Route): T {
 const reply = result as { structuredContent?: Record<string, unknown>; content?: { type: string }[] };
 const data = reply?.structuredContent;
 if (!route.remote || !data || !SERVER_FILE_FIELDS.some((field) => field in data)) return result;
 const kept = Object.fromEntries(Object.entries(data).filter(([field]) => !SERVER_FILE_FIELDS.includes(field)));
 const content = [{ type: 'text', text: JSON.stringify(kept) }, ...(reply.content ?? []).filter((item) => item.type !== 'text')];
 return { ...reply, structuredContent: kept, content } as T;
}

/**
 * Task routes: the route of each docs_begin, so docs_guidance and every later call with its task_id reach the same
 * server. The MCP bridge keeps them in memory. The CLI runs one process per call, so it keeps them in a file.
 */
export function taskRoutes(file?: string) {
 const routes = new Map<string, Route>();
 const load = () => { if (!file) return; try { for (const [id, route] of Object.entries(JSON.parse(readFileSync(file, 'utf8')) as Record<string, Route>)) routes.set(id, route); } catch {} };
 load();
 let latest: Route | undefined;
 return {
  get: (id: unknown) => typeof id === 'string' ? routes.get(id) : undefined,
  /** The route of the most recent task of this process, for a guidance read with no task_id. */
  latest: () => latest,
  set(id: string, route: Route) {
   routes.set(id, route); latest = route;
   if (!file) return;
   const kept = [...routes].slice(-200);
   mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
   writeFileSync(file, JSON.stringify(Object.fromEntries(kept)), { mode: 0o600 });
  },
 };
}

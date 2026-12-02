import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { Data, Effect } from 'effect';
import type { DocsProject } from '../discovery';

export type Registry = { schemaVersion: 1; workspaces: string[]; projects: DocsProject[] };
/** The registry file is not a registry, or it could not be read or written. */
export class RegistryError extends Data.TaggedError('RegistryError')<{ readonly message: string }> {}
/** The registry file does not exist. */
class NoRegistry extends Data.TaggedError('NoRegistry') {}
const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new RegistryError({ message: cause instanceof Error ? cause.message : String(cause) }) });

/** The registry, or a new one that lists `workspace` when the file does not exist. */
const readRegistryEffect = (file: string, workspace: string) => Effect.gen(function* () {
  const text = yield* Effect.tryPromise({
    try: () => readFile(file, 'utf8'),
    catch: (cause) => (cause as { code?: unknown })?.code === 'ENOENT' ? new NoRegistry() : new RegistryError({ message: cause instanceof Error ? cause.message : String(cause) }),
  });
  const value = yield* Effect.try({ try: (): any => JSON.parse(text), catch: (cause) => new RegistryError({ message: cause instanceof Error ? cause.message : String(cause) }) });
  if (value.schemaVersion !== 1 || !Array.isArray(value.workspaces) || !Array.isArray(value.projects)) return yield* new RegistryError({ message: 'Invalid Docs project registry' });
  return value as Registry;
}).pipe(Effect.catchTag('NoRegistry', (): Effect.Effect<Registry> => Effect.succeed({ schemaVersion: 1, workspaces: [workspace], projects: [] })));
/** Promise facade of readRegistryEffect. It rejects with RegistryError. */
export const readRegistry = (file: string, workspace: string): Promise<Registry> => Effect.runPromise(readRegistryEffect(file, workspace));

/** Write the registry through a temp file and a rename. Promise facade: it rejects with RegistryError. */
export const writeRegistry = (file: string, registry: Registry): Promise<void> => Effect.runPromise(Effect.gen(function* () {
  yield* attempt(() => mkdir(dirname(file), { recursive: true, mode: 0o700 }));
  const temporary = `${file}.${process.pid}.tmp`;
  yield* attempt(() => writeFile(temporary, JSON.stringify(registry, null, 2) + '\n', { mode: 0o600 }));
  yield* attempt(() => rename(temporary, file));
}));
export function mergeDiscovery(registry: Registry, workspace: string, projects: DocsProject[]): Registry {
  const next = new Map(registry.projects.map(p => [p.docsRoot, p]));
  for (const p of projects) next.set(p.docsRoot, { ...p, id: next.get(p.docsRoot)?.id ?? p.id });
  return { schemaVersion: 1, workspaces: [...new Set([...registry.workspaces, workspace])], projects: [...next.values()] };
}
/**
 * Serialized registry saves. A failed save is logged and resolves, so it never fails the reply that triggered it,
 * and the next save still runs.
 */
export function createRegistrySaver(save: () => Promise<void>, log: (message: string) => void = message => console.error(message)) {
  let chain = Promise.resolve();
  return () => (chain = chain.then(save).catch(error => log(`[docs] Could not save the project registry: ${error}`)));
}
/**
 * The discovery that an /rpc reply gives the registry. A docs_capabilities reply pages only the id and name of each
 * project, so the complete discovery of its scope.workspace comes from discover. Every other reply is its own
 * discovery, and the supervisor's remember ignores a reply that is not one.
 */
export const replyDiscovery = (reply: any, discover: (workspace: string) => Promise<unknown>): Promise<unknown> =>
  reply?.ok && typeof reply.scope?.workspace === 'string' ? discover(reply.scope.workspace) : Promise.resolve(reply);
export function projectRoute(pathname: string): { id: string; apiPath?: string; redirect?: string } | null {
  const match = pathname.match(/^\/projects\/([a-z0-9-]+)\/docs(\/.*)?$/);
  if (!match) return null;
  if (!match[2]) return { id: match[1]!, redirect: `${pathname}/` };
  if (match[2].startsWith('/api/')) return { id: match[1]!, apiPath: `/projects/${match[1]}/api/${match[2].slice(5)}` };
  // The workbench routes pages by hash; a path-style page URL would resolve its relative API calls under the page path.
  const page = match[2].replace(/^\/+|\/+$/g, '');
  return page ? { id: match[1]!, redirect: `/projects/${match[1]}/docs/#/${page}` } : { id: match[1]! };
}
export function localBrowserRequest(request: Request): boolean {
  const url = new URL(request.url);
  if (!['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return false;
  const origin = request.headers.get('origin');
  return (!origin || origin === url.origin) && !['cross-site', 'same-site'].includes(request.headers.get('sec-fetch-site') ?? '');
}

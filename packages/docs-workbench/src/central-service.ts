import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { realpath } from 'node:fs/promises';
import { Config, Data, Effect } from 'effect';

/**
 * The installed Docs service could not take this project. The message is what the user sees.
 * @public It is in the error type of runServeEffect (run-serve.ts), so the declaration output must name it.
 */
export class CentralServiceError extends Data.TaggedError('CentralServiceError')<{
  readonly message: string;
  readonly cause?: unknown;
}> {}

const failure = (cause: unknown) =>
  new CentralServiceError({ message: cause instanceof Error ? cause.message : String(cause), cause });

const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: failure });

/** The service state folder: CODECAINE_DOCS_STATE_DIR, else ~/.local/state/codecaine-docs. */
export const centralStateDirConfig = Config.String('CODECAINE_DOCS_STATE_DIR').pipe(
  Config.withDefault(join(homedir(), '.local/state/codecaine-docs')),
);

/** Connect ordinary serve commands to the installed service without a reverse package dependency. */
export const centralProjectUrlEffect = Effect.fn('centralProjectUrl')(function* (docsRoot: string, stateDir: string) {
  if (!(yield* attempt(() => Bun.file(join(stateDir, 'background.json')).exists()))) return null;
  const state = yield* attempt(() => Bun.file(join(stateDir, 'daemon.json')).json() as Promise<{ url: string; token: string }>);
  const origin = yield* Effect.try({ try: () => new URL(state.url), catch: failure });
  if (origin.protocol !== 'http:' || origin.hostname !== '127.0.0.1') {
    return yield* new CentralServiceError({ message: 'Invalid local Docs service address' });
  }
  const headers = { authorization: `Bearer ${state.token}`, 'content-type': 'application/json' };
  const health = yield* attempt(() => fetch(new URL('/health', origin), { headers, signal: AbortSignal.timeout(3000) }));
  if (!health.ok || !(yield* attempt(() => health.json() as Promise<{ central?: unknown }>)).central) {
    return yield* new CentralServiceError({ message: 'Start the installed Docs background service before opening this project.' });
  }
  const canonical = yield* attempt(() => realpath(docsRoot));
  const response = yield* attempt(() => fetch(new URL('/rpc', origin), { method: 'POST', headers, body: JSON.stringify({ workspace: dirname(canonical), name: 'docs_capabilities', arguments: {} }) }));
  const result = yield* attempt(() => response.json() as Promise<{ detail?: string; isError?: boolean; structuredContent?: { detail?: string } }>).pipe(
    Effect.orElseSucceed(() => ({}) as { detail?: string; isError?: boolean; structuredContent?: { detail?: string } }),
  );
  if (!response.ok) return yield* new CentralServiceError({ message: `Docs registration failed (${response.status}): ${result.detail ?? 'no detail'}` });
  if (result.isError) return yield* new CentralServiceError({ message: result.structuredContent?.detail ?? 'Docs registration failed' });
  // docs_capabilities registered the workspace's projects. The registry lists each one with its docs root.
  const { projects } = yield* attempt(async () => (await fetch(new URL('/api/projects', origin), { headers })).json() as Promise<{ projects: { id: string; docsRoot: string }[] }>);
  const project = projects.find(p => p.docsRoot === canonical);
  if (!project) return yield* new CentralServiceError({ message: `No normalized Docs corpus discovered at ${canonical}. Migrate it or configure its project docsRoot first.` });
  return new URL(`/projects/${encodeURIComponent(project.id)}/docs/`, origin).href;
});

/** Promise facade: reads the state folder from the environment, then asks the installed service. */
function centralProjectUrl(docsRoot: string): Promise<string | null> {
  return Effect.runPromise(
    Effect.gen(function* () {
      const stateDir = yield* centralStateDirConfig;
      return yield* centralProjectUrlEffect(docsRoot, stateDir);
    }),
  );
}

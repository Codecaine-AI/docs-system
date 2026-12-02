/**
 * The stdio MCP bridge. Each tool call goes to the docs server of its route (remote.ts): the local daemon, or the
 * remote server, which it never starts.
 *
 * `serveStdio` is the program `codecaine-docs mcp` runs under the CLI's one runner. Each request handler runs its
 * Effect with the services the bridge was built with.
 */
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, ListResourcesRequestSchema, ReadResourceRequestSchema, RootsListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { Data, Effect } from 'effect';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { daemonFetch, responseJson, routeState, type DaemonState, type DaemonUnavailable } from './lifecycle';
import { isFileUpload, uploadAssetFile } from './asset-upload';
import { capabilitiesPageRoute, centralProjects, clientReply, isHybrid, loadRemoteSettings, routeCall, routedArguments, settingsForCall, taskRoutes, type Route } from './remote';
import { identityFromEnv, newRunId } from '@codecaine-ai/action-log';
import manifest from '../package.json';
import { INSTRUCTIONS } from './instructions';

/** The docs server answered a request with an error status, or the guidance resource could not be read. */
export class DocsServiceError extends Data.TaggedError('DocsServiceError')<{ readonly message: string }> {}

/** The stdio transport did not connect. */
export class TransportFailed extends Data.TaggedError('TransportFailed')<{ readonly message: string }> {}

/** Build the bridge for one workspace and connect it to stdio. It resolves once connected. */
const connectStdio = Effect.fn('docs.mcp.connectStdio')(function* (initialWorkspace: string) {
 // workspace: the current one, which a docs_capabilities call sets. localWorkspace: the client's own one, for local projects in hybrid mode.
 let workspace = resolve(initialWorkspace); let localWorkspace = workspace; let rootsReady: Promise<void> = Promise.resolve();
 // Each call takes the remote route or the local one (remote.ts). The remote route never starts a local daemon.
 const remote = yield* loadRemoteSettings();
 const hybrid = isHybrid(remote);
 /** The server of each route, once it answered. A failed request drops its entry, so the next call checks it again. */
 const servers = new Map<boolean, DaemonState>();
 const tasks = taskRoutes();
 // With `central`, the central server's projects route remote too: asked when a call names a project, kept briefly.
 const central = remote?.central ? centralProjects(remote) : undefined;
 // The one runner of every request handler: the services this bridge was built with.
 const run = Effect.runPromiseWith(yield* Effect.context<never>());
 const connect = (isRemote: boolean) => {
  const known = servers.get(isRemote);
  return known ? Effect.succeed(known) : routeState(isRemote).pipe(Effect.tap((state) => Effect.sync(() => servers.set(isRemote, state))));
 };
 const forget = (isRemote: boolean) => Effect.sync(() => { servers.delete(isRemote); });
 /** One request to the server of a route. A failed remote request drops its cache entry, so the next call checks /health again. */
 const fetchOn = (isRemote: boolean, path: string, body?: unknown) => connect(isRemote).pipe(
  Effect.flatMap((state) => daemonFetch(state, path, body)),
  Effect.tap((response) => !response.ok && response.status >= 500 ? forget(isRemote) : Effect.void),
  Effect.tapError(() => forget(isRemote)),
 );
 if (!remote) yield* connect(false);
 const identity = { runId: newRunId(), ...identityFromEnv() };
 const server = new Server({ name: 'docs-system', version: manifest.version }, { capabilities: { tools: {}, resources: {} }, instructions: INSTRUCTIONS });
 // The route of the last docs_capabilities first page: its cursor pages follow it (capabilitiesPageRoute).
 let capabilitiesRoute: Route | undefined;
 const call = Effect.fn('docs.mcp.call')(function* (name: string, args: Record<string, unknown> = {}) {
  yield* Effect.tryPromise(() => rootsReady).pipe(Effect.ignore);
  // A call with a task_id follows its task. A guidance read with no task follows the latest task, so a remote task never starts a local daemon.
  const known = tasks.get(args.task_id) ?? (name === 'docs_guidance' && args.task_id === undefined ? tasks.latest() : undefined) ?? capabilitiesPageRoute(name, args, capabilitiesRoute);
  const settings = known ? remote : yield* Effect.tryPromise(() => settingsForCall(remote, args, central)).pipe(Effect.orElseSucceed(() => remote));
  const route = routeCall(settings, workspace, args, { localWorkspace, known });
  // A file_path upload reads the file here, on the client, and streams it to the server of the route.
  if (isFileUpload(name, args)) {
   return yield* connect(route.remote).pipe(
    Effect.flatMap((state) => uploadAssetFile(state, args, localWorkspace)),
    Effect.tapError(() => forget(route.remote)),
   );
  }
  const response = yield* fetchOn(route.remote, '/rpc', { workspace: route.workspace, name, arguments: routedArguments(name, route, args), identity });
  if (!response.ok) return yield* new DocsServiceError({ message: `Docs service error: ${response.status}` });
  const result = clientReply(yield* responseJson(response), route);
  if (name === 'docs_begin' && typeof result.structuredContent?.task_id === 'string') tasks.set(result.structuredContent.task_id, route);
  if (name === 'docs_capabilities' && args.cursor === undefined) capabilitiesRoute = route;
  if (name === 'docs_capabilities' && !result.isError && typeof result.structuredContent?.scope?.workspace === 'string') {
   // A remote reply names the server path. Keep the client path, which routes to it again. A local reply also sets the local workspace.
   if (route.remote) workspace = typeof args.workspace === 'string' ? resolve(args.workspace) : workspace;
   else workspace = localWorkspace = result.structuredContent.scope.workspace;
  }
  return result;
 });
 const unavailable = new DocsServiceError({ message: 'Docs service unavailable' });
 /** The tool list of the server of a route. */
 const toolsOn = (isRemote: boolean): Effect.Effect<any, DaemonUnavailable | DocsServiceError> => fetchOn(isRemote, '/tools').pipe(
  Effect.flatMap((response): Effect.Effect<any, DaemonUnavailable | DocsServiceError> => response.ok ? responseJson(response) : Effect.fail(unavailable)),
 );
 // In hybrid mode the tool list falls back to the local daemon, so code repos keep their tools while the remote server is down.
 const listTools = !remote ? toolsOn(false) : !hybrid ? toolsOn(true) : toolsOn(true).pipe(Effect.catch(() => forget(true).pipe(Effect.andThen(toolsOn(false)))));
 server.setRequestHandler(ListToolsRequestSchema, () => run(listTools));
 server.setRequestHandler(CallToolRequestSchema, request => run(call(request.params.name, request.params.arguments ?? {})));
 server.setRequestHandler(ListResourcesRequestSchema, () => ({ resources: [{ uri: 'codecaine://docs/guidance', name: 'docs-authoring-guidance', description: 'Current shared writing standards, style guide, and full component selection catalog in one text. Use docs_begin to pin it for editing.', mimeType: 'text/markdown' }] }));
 server.setRequestHandler(ReadResourceRequestSchema, request => run(Effect.gen(function* () {
  if (request.params.uri !== 'codecaine://docs/guidance') return yield* new DocsServiceError({ message: 'Unknown resource' });
  const result = yield* call('docs_guidance', { topic: 'all' });
  if (result.isError) return yield* new DocsServiceError({ message: result.structuredContent?.detail ?? 'Guidance unavailable' });
  return { contents: [{ uri: request.params.uri, mimeType: 'text/markdown', text: result.structuredContent.guidance }] };
 })));
 /** Take the workspace from the client's one file root. Explicit --workspace and docs_capabilities remain available otherwise. */
 const refreshRoots = Effect.gen(function* () {
  if (!server.getClientCapabilities()?.roots) return;
  const roots = yield* Effect.tryPromise(() => server.listRoots()).pipe(Effect.orElseSucceed(() => ({ roots: [] })));
  const local = roots.roots.filter(r => r.uri.startsWith('file:'));
  const only = local.length === 1 ? local[0] : undefined;
  if (only) workspace = localWorkspace = fileURLToPath(only.uri);
 });
 server.oninitialized = () => { rootsReady = run(refreshRoots); };
 server.setNotificationHandler(RootsListChangedNotificationSchema, () => run(refreshRoots));
 yield* Effect.tryPromise({ try: () => server.connect(new StdioServerTransport()), catch: (cause) => new TransportFailed({ message: cause instanceof Error ? cause.message : String(cause) }) });
 return server;
});

/** Serve the docs tools over stdio until the client disconnects: stdin ends or the transport closes. */
export const serveStdio = Effect.fn('docs.mcp.serveStdio')(function* (workspace: string) {
 const server = yield* Effect.acquireRelease(
  connectStdio(workspace),
  (server) => Effect.tryPromise(() => server.close()).pipe(Effect.ignore),
 );
 yield* Effect.callback<void>((resume) => {
  const done = () => resume(Effect.void);
  if (process.stdin.readableEnded) return done();
  process.stdin.once('end', done);
  process.stdin.once('close', done);
  server.onclose = done;
  return Effect.sync(() => {
   process.stdin.off('end', done);
   process.stdin.off('close', done);
  });
 });
}, Effect.scoped);

#!/usr/bin/env bun
/**
 * The codecaine-docs CLI. This module is the one runner: it reads Config from the process environment and then the
 * shared Codecaine env file (see codecaine-env.ts), and it is the only place that turns a failure into stderr text and
 * an exit code. stdout carries JSON (or, for `mcp`, the MCP protocol).
 */
import { BunRuntime } from '@effect/platform-bun';
import { Cause, Config, Console, Data, Effect, Runtime } from 'effect';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { identityFromEnv, newRunId } from '@codecaine-ai/action-log';
import { serveStdio } from './mcp';
import { runDaemon } from './daemon';
import { daemonFetch, ensureDaemon, readDaemonState, daemonHealthy, responseJson, stopDaemon, PACKAGE_ROOT, stateDirectory, routeState, type DaemonState } from './lifecycle';
import { isFileUpload, uploadAssetFile } from './asset-upload';
import { centralProjects, clientReply, endpoint, loadRemoteSettings, routeCall, routedArguments, settingsForCall, taskRoutes, type RemoteSettings } from './remote';
import { installClients, doctorClients, restoreInstallation } from './install';
import { loadGuidanceEffect } from './guidance';
import { guidanceManifest } from './guidance-manifest';
import { INSTRUCTIONS } from './instructions';
import { createDevelopmentSnapshot } from './snapshot';
import { createInteractionService } from './service';
import { discoverProjects } from './discovery';
import { readSetting } from './codecaine-env';

const USAGE = `Docs System\n\n  background install|start|stop|status      Manage the signed central service (default port 4820)\n  install [--write] [--clients codex,claude,pi]  Install the MCP entries and the pi extension (preview by default)\n  restore REPORT [--write]                  Restore a saved installation report
  doctor                                    Check installed bindings\n  mcp [--workspace PATH]                    Start stdio MCP bridge\n  capabilities [--workspace PATH]           Print the capabilities index with the project list\n  tools                                    List typed tools\n  call TOOL --args JSON [--workspace PATH]  Invoke tools for testing\n  ui [--workspace PATH] [--project ID] [--port 4808]  Open shared-authority workbench\n  guidance                                  Print the guidance snapshot id and sources\n  instructions                              Print the prompt block (MCP instructions)\n  manifest                                  Print the rule-unit manifest as JSON\n  snapshot [--out FILE]                     Record development snapshot\n  start | status | stop                     Control the shared local service`;

/** A command failed with a message for the person: the runner prints it on stderr and exits 1. */
class CliError extends Data.TaggedError('CliError')<{ readonly message: string }> {}

/** The command already printed its result, and the process exits with `code` and no further output. */
class ExitWith extends Data.TaggedError('ExitWith')<{ readonly code: number }> {
 override readonly [Runtime.errorReported] = false;
 override readonly [Runtime.errorExitCode] = this.code;
}

const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
/** One Promise step of a command. A rejection is the command's failure, with its message. */
const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new CliError({ message: messageOf(cause) }) });

const args = process.argv.slice(2); const command = args.shift() ?? 'help';
function option(name: string): string | undefined; function option(name: string, fallback: string): string;
function option(name: string, fallback?: string) { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; }
const workspace = resolve(option('--workspace') ?? readSetting(Config.String('CLAUDE_PROJECT_DIR').pipe(Config.withDefault(process.cwd()))));
const out = (value: unknown) => Console.log(JSON.stringify(value, null, 2));
/** With `central`, the central server's project list, kept briefly in a file across CLI processes (remote.ts centralProjects). */
const centralLookup = (remote: RemoteSettings | null) => remote?.central ? centralProjects(remote, { file: join(stateDirectory(), 'central-projects.json') }) : undefined;
/** The settings one call routes by (remote.ts settingsForCall). */
const settingsFor = (remote: RemoteSettings | null, toolArgs: Record<string, unknown>) => attempt(() => settingsForCall(remote, toolArgs, centralLookup(remote)));
/** The CLI prints JSON, so each image of a reply goes to a file on this machine, and the reply names that file. */
const savedImages = (result: any) => Effect.gen(function* () {
 if (!Array.isArray(result?.content) || !result.content.some((item: any) => item.type === 'image')) return result;
 const folder = join(tmpdir(), 'codecaine-docs-images'); yield* attempt(() => mkdir(folder, { recursive: true }));
 const content = yield* Effect.forEach(result.content as any[], (item: any) => {
  if (item.type !== 'image') return Effect.succeed(item);
  const path = join(folder, `${randomUUID()}.png`);
  return attempt(() => writeFile(path, Buffer.from(item.data, 'base64'))).pipe(Effect.as({ type: 'image', mimeType: item.mimeType, path }));
 }, { concurrency: 'unbounded' });
 return { ...result, content };
});
/** The id and name of every project in the workspace, read from each docs_capabilities page. */
const capabilityProjects = (state: DaemonState, workspace: string) => Effect.gen(function* () {
 const projects: { id: string, name: string }[] = []; let cursor: string | undefined;
 do {
  const response = yield* daemonFetch(state, '/rpc', { workspace, name: 'docs_capabilities', arguments: cursor === undefined ? {} : { cursor } });
  const text = yield* attempt(() => response.text());
  const result: any = yield* Effect.try({ try: () => JSON.parse(text), catch: () => new CliError({ message: `Docs service error ${response.status}: ${text}` }) });
  if (!response.ok) return yield* new CliError({ message: `Docs service error ${response.status}: ${result.detail ?? result.error ?? text}` });
  if (result.isError) return yield* new CliError({ message: result.structuredContent?.detail ?? 'docs_capabilities failed' });
  projects.push(...result.structuredContent.projects); cursor = result.structuredContent.next_cursor ?? undefined;
 } while (cursor !== undefined);
 return projects;
});
/** Run a child process with inherited stdio, and exit with its exit code. */
const runInherited = (cmd: string[]) => Effect.gen(function* () {
 const code = yield* attempt(() => Bun.spawn(cmd, { stdout: 'inherit', stderr: 'inherit' }).exited);
 if (code !== 0) return yield* new ExitWith({ code });
});

const background = Effect.gen(function* () {
 const action = args[0] ?? 'status';
 if (action === 'install') return yield* runInherited(['python3', join(PACKAGE_ROOT, 'scripts/install-background.py'), '--port', option('--port', '4820'), '--workspace', workspace]);
 if (action === 'stop') return yield* runInherited(['launchctl', 'bootout', `gui/${process.getuid?.() ?? 0}/ai.codecaine.docs`]);
 if (action === 'start') { const state = yield* ensureDaemon(); return yield* out({ url: state.url, pid: state.pid }); }
 if (action === 'status') {
  const state = yield* readDaemonState;
  return yield* out(state && (yield* daemonHealthy(state)) ? yield* daemonFetch(state, '/health').pipe(Effect.flatMap(responseJson)) : { running: false });
 }
 return yield* new CliError({ message: 'Use background install, start, stop, or status' });
});

/** capabilities, call and tools: one request to the server of the call's route. */
const toolCommand = Effect.gen(function* () {
 const name = command === 'capabilities' ? 'docs_capabilities' : args[0];
 const toolArgs: Record<string, unknown> = command === 'capabilities' ? {} : yield* Effect.try({ try: () => JSON.parse(option('--args', '{}')), catch: (cause) => new CliError({ message: messageOf(cause) }) });
 // The remote route (remote.ts) never starts a local daemon. tools asks the remote server whenever remote mode is on.
 // A call with a task_id follows the route of its docs_begin, which this file keeps across CLI processes.
 const remote = yield* loadRemoteSettings(); const tasks = taskRoutes(remote ? join(stateDirectory(), 'remote-tasks.json') : undefined);
 const known = tasks.get(toolArgs.task_id);
 const route = command === 'tools' ? { remote: !!remote, workspace } : routeCall(known ? remote : yield* settingsFor(remote, toolArgs), workspace, toolArgs, { known });
 const state = yield* routeState(route.remote);
 // A file_path upload reads the file on this machine and streams it to the server of the route.
 if (command === 'call' && name && isFileUpload(name, toolArgs)) {
  const result = yield* uploadAssetFile(state, toolArgs, workspace); yield* out(result);
  if (result.isError) return yield* new ExitWith({ code: 1 });
  return;
 }
 const response = command === 'tools' ? yield* daemonFetch(state, '/tools') : yield* daemonFetch(state, '/rpc', { workspace: route.workspace, name, arguments: routedArguments(name ?? '', route, toolArgs), identity: { runId: newRunId(), ...identityFromEnv() } });
 const result = yield* savedImages(clientReply(yield* responseJson(response), route)); yield* out(result);
 if (name === 'docs_begin' && typeof result.structuredContent?.task_id === 'string') tasks.set(result.structuredContent.task_id, route);
 if (!response.ok || result.isError) return yield* new ExitWith({ code: 1 });
});

const install = Effect.gen(function* () {
 const clients = option('--clients')?.split(',') as ('codex' | 'claude' | 'pi')[] | undefined;
 if (clients?.some(c => !['codex', 'claude', 'pi'].includes(c))) return yield* new CliError({ message: 'Clients must be codex,claude,pi' });
 const home = option('--home');
 return yield* out(yield* attempt(() => installClients({ ...(clients ? { clients } : {}), write: args.includes('--write'), ...(home ? { homeDir: home } : {}) })));
});

const restore = Effect.gen(function* () {
 const file = args[0]; if (!file) return yield* new CliError({ message: 'Provide a saved installation report' });
 return yield* out(yield* attempt(async () => restoreInstallation(await Bun.file(file).json(), { write: args.includes('--write') })));
});

const doctor = Effect.gen(function* () {
 const home = option('--home');
 const report = yield* attempt(() => doctorClients(home ? { homeDir: home } : {})); yield* out(report);
 if (!report.ok) return yield* new ExitWith({ code: 1 });
});

const snapshot = Effect.gen(function* () {
 const destination = resolve(option('--out', join(PACKAGE_ROOT, 'artifacts', 'snapshot.json')));
 const snapshot = yield* attempt(() => createDevelopmentSnapshot(createInteractionService().listTools()));
 yield* attempt(() => mkdir(resolve(destination, '..'), { recursive: true })); yield* attempt(() => writeFile(destination, JSON.stringify(snapshot, null, 2) + '\n'));
 return yield* out({ path: destination, snapshot: snapshot.snapshotId });
});

const ui = Effect.gen(function* () {
 // ui routes like a tool call: a mapped or remote project opens the remote server, never a local daemon.
 const remote = yield* loadRemoteSettings(); const projectOption = option('--project'); const uiArgs = projectOption ? { project: projectOption } : {};
 const route = routeCall(yield* settingsFor(remote, uiArgs), workspace, uiArgs);
 const state = yield* routeState(route.remote); const projects = yield* capabilityProjects(state, route.workspace);
 const id = projectOption ?? (projects.length === 1 ? projects[0]?.id : undefined);
 const project = projects.find(p => p.id === id || p.name === id); if (!project) return yield* new CliError({ message: `Choose --project from: ${projects.map(p => p.id).join(', ')}` });
 const health: any = yield* daemonFetch(state, '/health').pipe(Effect.flatMap(responseJson));
 if (health.central || state.remote) {
  const url = endpoint(state.url, `/projects/${encodeURIComponent(project.id)}/docs/`).href;
  yield* out({ url, project: project.id, central: true });
  if (!args.includes('--no-open') && process.platform === 'darwin') Bun.spawn(['open', url], { stdout: 'ignore', stderr: 'ignore' });
  return;
 }
 // The local service names projects as discoverProjects does, so its docs root comes from a local scan.
 const local = (yield* attempt(() => discoverProjects(workspace))).projects.find(p => p.id === project.id); if (!local) return yield* new CliError({ message: `Project ${project.id} is not in ${workspace}` });
 const { runServe } = yield* attempt(() => import('../../docs-workbench/src/run-serve'));
 yield* attempt(() => runServe({ docsRoot: local.docsRoot, port: Number(option('--port', '4808')), hostname: '127.0.0.1', sharedApi: { url: state.url, projectId: project.id, token: state.token } }));
});

const program = Effect.gen(function* () {
 switch (command) {
  case 'mcp': return yield* serveStdio(workspace);
  case 'daemon': return yield* runDaemon();
  case 'start': { const route = routeCall(yield* loadRemoteSettings(), workspace); const state = yield* routeState(route.remote); return yield* out({ url: state.url, pid: state.pid, remote: !!state.remote, stateDirectory: stateDirectory() }); }
  case 'stop': return yield* out(yield* stopDaemon);
  case 'status': { const state = yield* readDaemonState; return yield* out({ running: yield* daemonHealthy(state), url: state?.url, pid: state?.pid, packageRoot: state?.packageRoot, stateDirectory: stateDirectory() }); }
  case 'background': return yield* background;
  case 'capabilities': case 'call': case 'tools': return yield* toolCommand;
  case 'install': return yield* install;
  case 'restore': return yield* restore;
  case 'doctor': return yield* doctor;
  case 'snapshot': return yield* snapshot;
  case 'instructions': return yield* Console.log(INSTRUCTIONS);
  case 'manifest': return yield* out(guidanceManifest());
  case 'guidance': { const snapshot = yield* loadGuidanceEffect(); return yield* out({ snapshotId: snapshot.snapshotId, components: snapshot.components, sources: snapshot.sources }); }
  case 'ui': return yield* ui;
  default: return yield* Console.log(USAGE);
 }
});

/** The one place that turns a failure into what a person sees: its message on stderr. */
const report = (cause: Cause.Cause<unknown>) => {
 if (Cause.hasInterruptsOnly(cause)) return Effect.void;
 const error = Cause.squash(cause);
 if (error instanceof ExitWith) return Effect.void;
 return Console.error(messageOf(error));
};

program.pipe(
 Effect.tapCause(report),
 BunRuntime.runMain({ disableErrorReporting: true }),
);

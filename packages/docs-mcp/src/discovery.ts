import { createHash } from 'node:crypto';
import { validateDocDocument } from '@codecaine-ai/docs-model/doc-schema';
import { isExcludedDocPath } from '@codecaine-ai/docs-index/paths';
import { readDocsProjectConfig, type DocsProjectConfig } from '@codecaine-ai/docs-index/project-policy';
import { docsFs, realDocsRootPath } from '@codecaine-ai/docs-index/safe-path';
import { readFile, realpath, stat } from 'node:fs/promises';
import { Data, Effect } from 'effect';
import { inside } from './paths';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';

/** exclude: docsRoot-relative globs from codecaine.docs.json whose matches are not part of the project. */
export interface DocsProject { id: string; name: string; root: string; docsRoot: string; products: string[]; exclude?: string[] }
/** folders: every folder the scan looked for projects in (the workspace, the whole-folder project that holds it, each related registered root, declared and glob-matched folders and their ancestors, each glob's static prefix, each folder a shorter prefix of a nested glob matches). A change to any of their entries can change the result. */
export interface Discovery { workspace: string; projects: DocsProject[]; warnings: string[]; folders: string[] }
/** Discovery refused the workspace: a config it must read is not valid, or a project escapes its folder. */
export class DiscoveryFailed extends Data.TaggedError('DiscoveryFailed')<{ readonly message: string }> {}
const messageOf = (cause: unknown) => cause instanceof Error ? cause.message : String(cause);
const attempt = <A>(run: () => Promise<A>) => Effect.tryPromise({ try: run, catch: (cause) => new DiscoveryFailed({ message: messageOf(cause) }) });

/** A JSON file, or undefined when it does not exist. Any other read or parse failure refuses discovery. */
const json = (file: string) => Effect.tryPromise({
  try: async (): Promise<any> => JSON.parse(await readFile(file, 'utf8')),
  catch: (cause) => (cause as { code?: unknown })?.code === 'ENOENT' ? new MissingFile() : new DiscoveryFailed({ message: `Cannot read ${file}: ${messageOf(cause)}` }),
}).pipe(Effect.catchTag('MissingFile', () => Effect.succeed(undefined)));
/** A file that does not exist. */
class MissingFile extends Data.TaggedError('MissingFile') {}
const directory = (path: string) => Effect.tryPromise(() => stat(path)).pipe(Effect.map((s) => s.isDirectory()), Effect.orElseSucceed(() => false));
/** Every match of a glob, in scan order. */
const matches = (pattern: string, options: { cwd: string; onlyFiles: boolean }) => attempt(() => Array.fromAsync(new Bun.Glob(pattern).scan(options)));
/** The first match of a glob that `accept` accepts. The scan stops there, so a large corpus is not listed whole. */
async function firstMatch(pattern: string, options: { cwd: string; onlyFiles: boolean; followSymlinks: boolean }, accept: (file: string) => Promise<boolean>): Promise<string | undefined> {
  for await (const file of new Bun.Glob(pattern).scan(options)) if (await accept(file)) return file;
  return undefined;
}
/** codecaine.docs.json with docsRoot "." makes its whole folder one docs project. */
const wholeFolderProject = (config: DocsProjectConfig | undefined) => config?.docsRoot === '.' || config?.docsRoot === './';
/**
 * Every codecaine.docs.json is read through the structural validator every
 * host's policy loader uses (docs-index/project-policy): unparsable JSON, a
 * non-object, invalid products, a present non-string docsRoot, a docsRoot
 * outside its folder or an invalid exclude all refuse, here and in every host.
 */
const projectConfig = (folder: string) => attempt(() => readDocsProjectConfig(join(folder, 'codecaine.docs.json')));
/**
 * registered: project roots another scan found (the supervisor's registry). A registered root that holds the
 * workspace, or that the workspace holds, is a candidate too and passes the same checks. Every other registered
 * root stays out. A registered root that fails a check adds no warning: the registry keeps old entries.
 */
export const discoverProjectsEffect = Effect.fn('discovery.discover')(function* (input: string, options: { registered?: string[] } = {}) {
  const workspace = yield* attempt(() => realpath(resolve(input)));
  if (!(yield* directory(workspace))) return yield* new DiscoveryFailed({ message: 'Workspace must be a directory' });
  const warnings: string[] = [];
  const candidates = new Set<string>([workspace]);
  const quiet = new Set<string>();
  for (const listed of options.registered ?? []) {
    const root = yield* Effect.tryPromise(() => realpath(listed)).pipe(Effect.orElseSucceed(() => undefined));
    if (root === undefined) continue;
    if (candidates.has(root) || !(inside(root, workspace) || inside(workspace, root))) continue;
    candidates.add(root); quiet.add(root);
  }
  const manifestConfig = yield* projectConfig(workspace);
  const manifest: any = manifestConfig?.record;
  const members = yield* json(join(workspace, 'members.json'));
  const pkg = yield* json(join(workspace, 'package.json'));
  const declared: string[] = [
    ...(Array.isArray(members) ? members.map(m => m.dir).filter(x => typeof x === 'string') : []),
    ...(Array.isArray(manifest?.projects) ? manifest.projects : []),
  ];
  for (const name of declared) {
    if (typeof name !== 'string') return yield* new DiscoveryFailed({ message: 'codecaine.docs.json projects must be relative paths' });
    const target = resolve(workspace, name);
    if (!inside(workspace, target)) return yield* new DiscoveryFailed({ message: `Project escapes workspace: ${name}` });
    if (yield* directory(target)) {
      const canonical = yield* attempt(() => realpath(target));
      if (!inside(workspace, canonical)) return yield* new DiscoveryFailed({ message: `Project symlink escapes workspace: ${name}` });
      candidates.add(canonical);
    } else warnings.push(`Declared project unavailable: ${name}`);
  }
  const patterns = Array.isArray(pkg?.workspaces) ? pkg.workspaces : pkg?.workspaces?.packages;
  const prefixes = new Set<string>();
  if (Array.isArray(patterns)) for (const pattern of patterns) {
    if (typeof pattern !== 'string' || isAbsolute(pattern) || pattern.split('/').includes('..') || pattern.includes('**')) continue;
    // The folder above the first glob segment: a new match is a new entry in it or below a folder already matched.
    const fixed = pattern.split('/'); const glob = fixed.findIndex(x => /[*?[{]/.test(x));
    prefixes.add(resolve(workspace, ...(glob < 0 ? fixed.slice(0, -1) : fixed.slice(0, glob))));
    // Each shorter prefix past the first glob segment (packages/* and packages/*/sub for packages/*/sub/*): a new match below a folder it matches changes that folder.
    if (glob >= 0) for (let end = glob + 1; end < fixed.length; end++) for (const match of yield* matches(fixed.slice(0, end).join('/'), { cwd: workspace, onlyFiles: false })) {
      const target = resolve(workspace, match);
      if (yield* directory(target)) prefixes.add(target);
    }
    for (const match of yield* matches(pattern, { cwd: workspace, onlyFiles: false })) {
      const target = resolve(workspace, match);
      if (!(yield* directory(target))) continue;
      const canonical = yield* attempt(() => realpath(target));
      if (!inside(workspace, canonical)) continue;
      // Workspace members often live under product/packages/*. Include their ancestor repo.
      let cursor = canonical;
      while (inside(workspace, cursor)) { candidates.add(cursor); if (cursor === workspace) break; cursor = dirname(cursor); }
    }
  }
  const projects: DocsProject[] = [];
  const roots = new Set<string>();
  // A folder inside a whole-folder project (docsRoot ".") is part of that project, never its own.
  const ancestorConfigs = new Map<string, boolean>();
  const wholeFolderAncestor = (root: string) => Effect.gen(function* () {
    for (let folder = dirname(root); ; folder = dirname(folder)) {
      let whole = ancestorConfigs.get(folder);
      if (whole === undefined) {
        // Fail closed: a malformed enclosing config refuses discovery, as it refuses every host below it.
        whole = wholeFolderProject(yield* projectConfig(folder));
        ancestorConfigs.set(folder, whole);
      }
      if (whole) return folder;
      if (folder === dirname(folder)) return undefined;
    }
  });
  // A workspace inside a whole-folder project lists that project: the workspace is part of it.
  const enclosing = yield* wholeFolderAncestor(workspace);
  if (enclosing !== undefined) { candidates.add(enclosing); quiet.delete(enclosing); }
  const warn = (root: string, warning: string) => { if (!quiet.has(root)) warnings.push(warning); };
  const consider = (root: string) => Effect.gen(function* () {
    const ancestor = yield* wholeFolderAncestor(root);
    if (ancestor !== undefined) { warn(root, `Inside docs project ${ancestor}: ${root}`); return; }
    const validated = root === workspace ? manifestConfig : yield* projectConfig(root);
    const config: any = validated?.record;
    const products: string[] = validated?.products ?? ['docs'];
    if (!products.includes('docs')) return;
    const exclude = validated?.exclude ?? [];
    const docs = validated?.docsRootPath ?? resolve(root, 'docs');
    if (!inside(root, docs)) return yield* new DiscoveryFailed({ message: `docsRoot must be inside project: ${root}` });
    if (!(yield* directory(docs))) return;
    // The docs root's canonical identity comes from the chokepoint module.
    const docsRoot = yield* Effect.try({ try: () => realDocsRootPath(docs), catch: (cause) => new DiscoveryFailed({ message: messageOf(cause) }) });
    if (!inside(root, docsRoot)) return yield* new DiscoveryFailed({ message: `docsRoot symlink escapes project: ${root}` });
    // Recognize the normalized model; never treat arbitrary Markdown directories as migrated corpora.
    const found = yield* attempt(() => firstMatch('**/doc.json', { cwd: docsRoot, onlyFiles: true, followSymlinks: false }, async (file) => {
      if (file.split('/').some(x => x.startsWith('.') || x === 'node_modules')) return false;
      // An excluded doc.json is not part of the corpus, so it cannot make one.
      if (isExcludedDocPath(file, exclude)) return false;
      // The document itself is read through the docs-root chokepoint (refused paths read as malformed).
      const doc = await docsFs(docsRoot).readFile(file, 'utf8').then((text: string): unknown => JSON.parse(text)).catch(() => undefined);
      if (doc === undefined) { warn(root, `Malformed document skipped during discovery: ${join(docsRoot,file)}`); return false; }
      return validateDocDocument(doc).ok;
    }));
    if (found === undefined) { warn(root, `No normalized doc.json corpus found: ${docs}`); return; }
    if (roots.has(docsRoot)) return;
    roots.add(docsRoot);
    const name = config?.name ?? basename(root);
    if (typeof name !== 'string') return yield* new DiscoveryFailed({ message: `Invalid project name: ${root}` });
    const slug = name.toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/-+/g, '-');
    const id = `${slug}-${createHash('sha256').update(docsRoot).digest('hex').slice(0, 8)}`;
    projects.push({ id, name, root, docsRoot, products, ...(exclude.length ? { exclude } : {}) });
  });
  for (const root of [...candidates].sort()) {
    // A registered root that fails a check is skipped, so one stale registry entry never fails the workspace.
    yield* consider(root).pipe(Effect.catch((error) => quiet.has(root) ? Effect.void : Effect.fail(error)));
  }
  const discovery: Discovery = { workspace, projects, warnings, folders: [...new Set([...candidates, ...prefixes])] };
  return discovery;
});

/** Promise facade of discoverProjectsEffect. It rejects with DiscoveryFailed. */
export const discoverProjects = (input: string, options: { registered?: string[] } = {}): Promise<Discovery> => Effect.runPromise(discoverProjectsEffect(input, options));

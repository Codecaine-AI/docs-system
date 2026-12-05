import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { Data, Effect } from 'effect';
import { PACKAGE_ROOT } from './lifecycle';
import { loadGuidance } from './guidance';

export interface SnapshotRoots {
  readonly docsRoot: string;
  readonly coreRoot: string;
}

const defaultRoots: SnapshotRoots = {
  docsRoot: resolve(PACKAGE_ROOT, '../..'),
  coreRoot: resolve(PACKAGE_ROOT, '../../..'),
};

const packagePaths = [
  'docs-system/packages/docs-mcp',
  'docs-system/packages/docs-model',
  'docs-system/packages/docs-server',
  'docs-system/packages/docs-index',
  'docs-system/packages/docs-workbench',
  'canvas/packages/canvas',
  'sequence/packages/sequence',
  'annotations',
] as const;

const PACKAGE_SPECIFIERS: Readonly<Record<string, string>> = {
  'canvas/packages/canvas': '@codecaine-ai/canvas/package.json',
  'sequence/packages/sequence': '@codecaine-ai/sequence/package.json',
  annotations: '@codecaine-ai/annotations/package.json',
};

const REPO_SPECIFIERS: Readonly<Record<string, string>> = {
  canvas: '@codecaine-ai/canvas/package.json',
  sequence: '@codecaine-ai/sequence/package.json',
  annotations: '@codecaine-ai/annotations/package.json',
  'agent-kernel': '@codecaine-ai/agent-kernel/package.json',
  'prompt-kit': '@codecaine-ai/prompt-kit/package.json',
};

const REPOSITORY_NAMES = ['docs-system', 'canvas', 'sequence', 'annotations', 'agent-kernel', 'prompt-kit'] as const;

function resolveModulePackageDir(specifier: string, docsRoot: string): string | undefined {
  const req = createRequire(join(docsRoot, 'packages/docs-mcp/package.json'));
  try {
    return dirname(realpathSync(req.resolve(specifier)));
  } catch {
    return undefined;
  }
}

/** Resolve a runtime package root through the active runtime's module resolver before falling back to coreRoot. */
export function resolvePackageRoot(path: string, roots: SnapshotRoots = defaultRoots): string {
  if (path.startsWith('docs-system/')) return join(roots.docsRoot, path.slice('docs-system/'.length));
  const specifier = PACKAGE_SPECIFIERS[path];
  if (specifier) {
    const resolved = resolveModulePackageDir(specifier, roots.docsRoot);
    if (resolved) return resolved;
  }
  return join(roots.coreRoot, path);
}

/** A runtime file, a guidance source or git could not be read. */
class SnapshotReadFailed extends Data.TaggedError('SnapshotReadFailed')<{ readonly message: string }> {}
const attempt = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new SnapshotReadFailed({ message: cause instanceof Error ? cause.message : String(cause) }) });

/** git's trimmed output, or null when it exits non-zero. */
const git = (root: string, args: string[]) =>
  Effect.gen(function* () {
    const run = Bun.spawn(['git', '-C', root, ...args], { stdout: 'pipe', stderr: 'pipe' });
    const text = yield* attempt(() => new Response(run.stdout).text());
    return (yield* attempt(() => run.exited)) === 0 ? text.trim() : null;
  });

const resolveRepoGitRoot = (name: string, roots: SnapshotRoots) =>
  Effect.gen(function* () {
    if (name === 'docs-system') {
      return (yield* git(roots.docsRoot, ['rev-parse', '--show-toplevel'])) ?? roots.docsRoot;
    }
    const specifier = REPO_SPECIFIERS[name];
    if (specifier) {
      const pkgDir = resolveModulePackageDir(specifier, roots.docsRoot);
      if (pkgDir) {
        return (yield* git(pkgDir, ['rev-parse', '--show-toplevel'])) ?? pkgDir;
      }
    }
    return join(roots.coreRoot, name);
  });

const runtimePackage = (path: string, roots: SnapshotRoots) =>
  Effect.gen(function* () {
    const root = resolvePackageRoot(path, roots);
    const manifest = JSON.parse(yield* attempt(() => readFile(join(root, 'package.json'), 'utf8')));
    const hash = createHash('sha256');
    hash.update(yield* attempt(() => readFile(join(root, 'package.json'))));
    const sources = [...new Bun.Glob('src/**/*.{ts,tsx,json}').scanSync({ cwd: root, onlyFiles: true })]
      .filter((f) => !f.includes('__tests__') && !f.includes('__fixtures__') && !f.endsWith('.test.ts') && !f.endsWith('.test.tsx'))
      .sort();
    for (const file of sources) hash.update(file).update(yield* attempt(() => readFile(join(root, file))));
    return { name: manifest.name, version: manifest.version, path, sourceHash: hash.digest('hex'), dependencies: manifest.dependencies ?? {} };
  });

/** Each runtime package with the hash of its manifest and sources. */
const runtimePackages = (roots: SnapshotRoots = defaultRoots) =>
  Effect.forEach(packagePaths, (path) => runtimePackage(path, roots), { concurrency: 'unbounded' });

/** Promise facade: the hash of every runtime package. */
export const runtimeHash = (roots: SnapshotRoots = defaultRoots) =>
  Effect.runPromise(runtimePackages(roots).pipe(Effect.map((packages) => createHash('sha256').update(JSON.stringify(packages)).digest('hex'))));

/** Promise facade: the development snapshot of this checkout, its linked repos and the guidance it serves. */
export const createDevelopmentSnapshot = (toolContract?: unknown, roots: SnapshotRoots = defaultRoots) =>
  Effect.runPromise(
    Effect.gen(function* () {
      const guidance = yield* attempt(() => loadGuidance());
      const packages = yield* runtimePackages(roots);
      const repositories = yield* Effect.forEach(
        REPOSITORY_NAMES,
        (name) =>
          Effect.gen(function* () {
            const repoRoot = yield* resolveRepoGitRoot(name, roots);
            return {
              name,
              commit: yield* git(repoRoot, ['rev-parse', 'HEAD']),
              dirty: !!(yield* git(repoRoot, ['status', '--porcelain', '--untracked-files=normal'])),
            };
          }),
        { concurrency: 'unbounded' },
      );
      const body = {
        schemaVersion: 1,
        kind: 'local-development',
        packages,
        repositories,
        guidanceSnapshot: guidance.snapshotId,
        guidanceSources: guidance.sources,
        toolContractHash: toolContract ? createHash('sha256').update(JSON.stringify(toolContract)).digest('hex') : null,
        clients: ['codex', 'claude', 'pi'],
      };
      return { ...body, snapshotId: createHash('sha256').update(JSON.stringify(body)).digest('hex'), createdAt: new Date().toISOString() };
    }),
  );

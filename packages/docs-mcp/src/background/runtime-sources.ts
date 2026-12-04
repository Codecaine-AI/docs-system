import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';

const CANVAS_FAMILY_GUIDE_IDS = ['system-map', 'flow', 'hierarchy', 'state-machine', 'data-model'] as const;

const MODEL_SOURCE_FILES = [
  'authoring-guidance.ts',
  'block-choice.ts',
  'visual-component-guidance.ts',
  'project-markdown.ts',
  'components/chart/guide.ts',
] as const;

/** Resolve the installed @codecaine-ai/canvas family-guides entry and its authoring directory. */
export function resolveCanvasAuthoringDir(entry: string): { entryFile: string; authoringDir: string } {
  const entryFile = createRequire(entry).resolve('@codecaine-ai/canvas/family-guides');
  return { entryFile, authoringDir: dirname(entryFile) };
}

/** Hash every guidance runtime source so managed single-file bundles bake their source hashes once. */
export async function collectRuntimeSourceHashes(sourceRoot: string, entry: string): Promise<Record<string, string>> {
  const sourcePaths = MODEL_SOURCE_FILES.map(p => `packages/docs-model/src/${p}`);
  for await (const path of new Bun.Glob('packages/docs-model/src/components/*/manifest.ts').scan(sourceRoot)) {
    sourcePaths.push(path);
  }
  const { entryFile, authoringDir } = resolveCanvasAuthoringDir(entry);
  const resolved: Array<{ key: string; file: string }> = [
    ...sourcePaths.map(path => ({ key: path, file: join(sourceRoot, path) })),
    { key: '@codecaine-ai/canvas/authoring/family-guides.ts', file: entryFile },
    ...CANVAS_FAMILY_GUIDE_IDS.map(id => ({
      key: `@codecaine-ai/canvas/authoring/guides/${id}.prompt.json`,
      file: join(authoringDir, 'guides', `${id}.prompt.json`),
    })),
  ];
  const entries = await Promise.all(
    resolved.map(async ({ key, file }) => [key, createHash('sha256').update(await readFile(file)).digest('hex')] as const),
  );
  return Object.fromEntries(entries);
}

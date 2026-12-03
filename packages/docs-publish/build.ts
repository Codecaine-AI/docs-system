import { mkdir, writeFile, rm, readFile, cp, copyFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Data, Effect } from 'effect';
import { bundleConfig } from './src/bundle';
/** One entry did not bundle; `logs` are Bun.build's messages (or the error it threw). */
class BundleFailed extends Data.TaggedError('BundleFailed')<{ readonly entry: string; readonly message: string; readonly logs: unknown }> {}
const root = import.meta.dir;
await rm(`${root}/dist`, {recursive:true,force:true});
await mkdir(`${root}/dist/browser`, {recursive:true});
const entries = [['publish.ts','node','dist/node'],['search.ts','browser','dist'],['search-widget.ts','browser','dist/browser'],['viewers.ts','browser','dist/browser'],['editor.ts','browser','dist/browser']] as const;
// The bundles, one at a time; the first failure stops the build.
await Effect.runPromise(Effect.forEach(entries, ([entry, target, outdir]) =>
  Effect.tryPromise({
    try: () => Bun.build(bundleConfig(entry, target, `${root}/${outdir}`)),
    catch: (logs) => new BundleFailed({entry, message: `Failed ${entry}`, logs}),
  }).pipe(Effect.filterOrFail((result) => result.success, (result) => new BundleFailed({entry, message: `Failed ${entry}`, logs: result.logs}))),
{discard: true}));
// The measured fonts: dist/fonts.css (@font-face for hosts and the viewers) and
// dist/fonts/ (woff2 for browsers, the TTFs the Node publisher shapes with,
// OFL licenses). dist/node/publish.js finds the TTFs at ../fonts and HarfBuzz's
// WASM next to itself.
const textMeasure = dirname(Bun.resolveSync('@codecaine-ai/text-measure/fonts.css', `${root}/src`));
await cp(`${textMeasure}/fonts`, `${root}/dist/fonts`, {recursive:true});
await copyFile(`${textMeasure}/fonts.css`, `${root}/dist/fonts.css`);
await copyFile(resolve(dirname(Bun.resolveSync('harfbuzzjs', textMeasure)), 'harfbuzz.wasm'), `${root}/dist/node/harfbuzz.wasm`);
const {build} = await import('vite');
const {default:tailwind} = await import('@tailwindcss/vite');
// docs.css imports the design-system fonts.css: Vite emits its woff2 files next to docs.css under
// their own names ("[name][extname]"), and base './' writes their url()s relative to the sheet, so a
// host can serve dist/styles from any path. The stylesheets keep their names (docs.css, editor.css).
await build({
  configFile: false,
  root,
  base: './',
  plugins: [tailwind()],
  build: {
    outDir: 'dist/styles',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        docs: fileURLToPath(import.meta.resolve('./src/styles.css')),
        editor: fileURLToPath(import.meta.resolve('./src/editor.css')),
      },
      output: { assetFileNames: '[name][extname]' },
    },
  },
});
const git = (...args:string[]) => execFileSync('git', args, {cwd:resolve(root,'../..'),encoding:'utf8'}).trim();
await writeFile(`${root}/dist/provenance.json`, JSON.stringify({version:JSON.parse(await readFile(`${root}/package.json`,'utf8')).version,docsCommit:git('rev-parse','HEAD'),dirty:!!git('status','--porcelain'),canvasCommit:git('-C','external/canvas','rev-parse','HEAD'),sequenceCommit:git('-C','external/sequence','rev-parse','HEAD'),note:'Local compatibility artifact; package bytes are pinned by the consuming lockfile. Release from clean tagged sources before production.'},null,2));

import { resolve } from 'node:path';
import type { BuildConfig } from 'bun';
const packageRoot = resolve(import.meta.dir, '..');
// The "production" condition picks Effect UI's production modules (#dev -> devOff, #hot -> hotOff):
// no development checks and no hot reload in the published bundles.
export const bundleConfig = (entry: string, target: 'node' | 'browser', outdir: string): BuildConfig => ({entrypoints:[`${packageRoot}/src/${entry}`], target, splitting: target === 'browser', outdir, minify: true, conditions: ['production'], define: {'process.env.NODE_ENV': '"production"'}});

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { FONT_FACES } from './font-faces';

/**
 * Bun macro (imported with `{type: 'macro'}`): reads the woff2 faces that
 * @codecaine-ai/text-measure bundles at BUILD time, as base64 keyed by file
 * stem ("Inter-SemiBold"), so the published package can embed them in
 * diagram SVGs without a docs-system checkout.
 */
export function readBundledWoff2(): Record<string, string> {
  const fontsDir = resolve(dirname(Bun.resolveSync('@codecaine-ai/text-measure/fonts.css', import.meta.dir)), 'fonts');
  const files = Object.values(FONT_FACES).flatMap(family => Object.values(family));
  return Object.fromEntries(files.map(file => [file, readFileSync(resolve(fontsDir, `${file}.woff2`)).toString('base64')]));
}

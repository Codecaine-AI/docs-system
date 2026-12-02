import { expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { codecaineEnv, currentEnv, parseCodecaineEnv } from './codecaine-env';

test('parses KEY=value lines and skips comments, blanks, malformed lines, and empty values', () => {
 expect(parseCodecaineEnv('# note\n\nA=1\nexport B = "two words"\nC=\nnot a line\nD=\'x=y\'\n')).toEqual({ A: '1', B: 'two words', D: 'x=y' });
});

test('the process environment wins and a key added later is read without a restart', async () => {
 const dir = await mkdtemp(join(tmpdir(), 'codecaine-env-'));
 const file = join(dir, 'env');
 const env = { CODECAINE_ENV_FILE: file, CODECAINE_TEST_SET: 'from-process', CODECAINE_TEST_EMPTY: '' };
 expect(codecaineEnv('CODECAINE_TEST_KEY', env)).toBeUndefined();
 await writeFile(file, 'CODECAINE_TEST_KEY=from-file\nCODECAINE_TEST_SET=from-file\nCODECAINE_TEST_EMPTY=from-file\n');
 expect(codecaineEnv('CODECAINE_TEST_KEY', env)).toBe('from-file');
 expect(codecaineEnv('CODECAINE_TEST_SET', env)).toBe('from-process');
 // An empty variable counts as unset, so the file fills it.
 expect(codecaineEnv('CODECAINE_TEST_EMPTY', env)).toBe('from-file');
 await rm(dir, { recursive: true, force: true });
});

test('currentEnv lays the process environment over the env file', () => {
 const merged = currentEnv();
 expect(merged.PATH).toBe(Bun.env.PATH);
});

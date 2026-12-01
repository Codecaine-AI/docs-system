import { expect, test } from 'bun:test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getBacklinksDb, hasBacklinksDb, primeBacklinksDb } from '@codecaine-ai/docs-server';

test('a primed backlinks open that fails is not cached, so the next read opens again', async () => {
  const root = await mkdtemp(join(tmpdir(), 'docs-backlinks-prime-'));
  try {
    const failed = Promise.reject(new Error('fenced while opening'));
    primeBacklinksDb(root, failed);
    await expect(failed).rejects.toThrow('fenced while opening');
    await Bun.sleep(0);
    expect(hasBacklinksDb(root)).toBe(false);
    const db = await getBacklinksDb(root);
    expect(db.query('SELECT count(*) AS n FROM backlinks').get()).toEqual({ n: 0 });
    db.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});

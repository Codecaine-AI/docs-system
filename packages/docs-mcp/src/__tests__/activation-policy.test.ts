import { expect, test } from 'bun:test';
import { closeSync, openSync, writeSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authenticatedHealth, backoffMs, canActivate, createBackoff, createLogOnce, createStateLog, readRuntimeHealth, rotateLog } from '../background/activation-policy';

test('backoff doubles from 1 s and caps at 60 s', () => {
  expect([0, 1, 2, 3, 4, 5, 6, 7, 20].map(backoffMs)).toEqual([1000, 2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000]);
});

test('backoff is due only after the delay, and reset makes it due at once', () => {
  let now = 0;
  const backoff = createBackoff(() => now);
  expect(backoff.due()).toBe(true);
  backoff.refuse();
  now = 999; expect(backoff.due()).toBe(false);
  now = 1000; expect(backoff.due()).toBe(true);
  backoff.refuse();
  now = 2999; expect(backoff.due()).toBe(false);
  now = 3000; expect(backoff.due()).toBe(true);
  backoff.reset();
  backoff.refuse();
  now = 4000; expect(backoff.due()).toBe(true);
});

test('activation needs zero tasks and zero drafts', () => {
  expect(canActivate({ tasks: 0, drafts: 0 })).toBe(true);
  for (const health of [undefined, null, {}, { tasks: 0 }, { drafts: 0 }]) expect(canActivate(health)).toBe(false);
  for (const value of [1, -1, 0.5, NaN, Infinity, '0', '', false, null, undefined]) {
    expect(canActivate({ tasks: 0, drafts: value })).toBe(false);
    expect(canActivate({ tasks: value, drafts: 0 })).toBe(false);
  }
});

test('runtime health requires a successful response, matching identity and both counts', async () => {
  const service = { service: 'codecaine-docs-runtime', build: 'one' } as const;
  const valid = { ...service, tasks: 2, drafts: 0 };
  expect(await readRuntimeHealth(Response.json(valid), 'one')).toEqual(valid);
  await expect(readRuntimeHealth(Response.json(valid, { status: 503 }), 'one')).rejects.toThrow('503');
  await expect(readRuntimeHealth(Response.json(valid), 'two')).rejects.toThrow('Invalid runtime health');
  for (const body of [{ ...valid, service: 'other' }, { ...service, tasks: 0 }, { ...valid, drafts: -1 }, { ...valid, tasks: 1.5 }, { ...valid, drafts: '0' }]) {
    await expect(readRuntimeHealth(Response.json(body), 'one')).rejects.toThrow('Invalid runtime health');
  }
});

test('authenticated health never presents missing or superseded evidence as zero counts', async () => {
  const status = { build: 'one', ready: true };
  const health = { service: 'codecaine-docs-runtime', build: 'one', tasks: 0, drafts: 0 } as const;
  for (const missing of [undefined, { ...health, build: 'old' }]) {
    const response = authenticatedHealth(status, 1, missing);
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ ready: false, tasks: null, drafts: null, activeRequests: 1 });
  }
  const available = authenticatedHealth(status, 0, health);
  expect(available.status).toBe(200);
  expect(await available.json()).toMatchObject({ ready: true, tasks: 0, drafts: 0, activeRequests: 0 });
});

test('log-once logs a miss once and a recovery once', () => {
  const logs: string[] = [];
  const once = createLogOnce(m => logs.push(m));
  once.hit('a', 'back');
  once.miss('a', 'gone'); once.miss('a', 'gone');
  once.hit('a', 'back'); once.hit('a', 'back');
  once.miss('a', 'gone');
  expect(logs).toEqual(['gone', 'back', 'gone']);
});

test('state log reports only changes, and again after reset', () => {
  const logs: string[] = [];
  const state = createStateLog(m => logs.push(m));
  state.report('2 tasks'); state.report('2 tasks'); state.report('1 task'); state.reset(); state.report('1 task');
  expect(logs).toEqual(['2 tasks', '1 task', '1 task']);
});

test('rotateLog keeps the old bytes in .1 and the open append writer continues at offset 0', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'docs-log-rotate-'));
  const path = join(dir, 'background.log');
  const fd = openSync(path, 'a');
  try {
    writeSync(fd, 'old line one\nold line two\n');
    expect(await rotateLog(path, 1000)).toBe(false);
    expect(await rotateLog(path, 10)).toBe(true);
    expect(await readFile(`${path}.1`, 'utf8')).toBe('old line one\nold line two\n');
    expect(await readFile(path, 'utf8')).toBe('');
    writeSync(fd, 'new\n');
    expect(await readFile(path, 'utf8')).toBe('new\n');
  } finally { closeSync(fd); await rm(dir, { recursive: true, force: true }); }
});

test('rotateLog overwrites an existing .1 and ignores a missing log', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'docs-log-rotate-'));
  const path = join(dir, 'background.log');
  try {
    expect(await rotateLog(path, 10)).toBe(false);
    await writeFile(`${path}.1`, 'stale');
    await writeFile(path, 'x'.repeat(20));
    expect(await rotateLog(path, 10)).toBe(true);
    expect(await readFile(`${path}.1`, 'utf8')).toBe('x'.repeat(20));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

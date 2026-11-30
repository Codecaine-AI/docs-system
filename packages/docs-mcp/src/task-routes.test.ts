import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { taskRoutes } from './remote';

test('persists both tasks when two CLI calls start before either saves its route', () => {
 const dir = mkdtempSync(join(tmpdir(), 'docs-task-routes-'));
 try {
  const file = join(dir, 'routes.json');
  const first = taskRoutes(file);
  const second = taskRoutes(file);
  const firstRoute = { remote: false, workspace: '/synthetic/first' };
  const secondRoute = { remote: false, workspace: '/synthetic/second' };
  first.set('first', firstRoute);
  second.set('second', secondRoute);

  const reopened = taskRoutes(file);
  expect([reopened.get('first'), reopened.get('second')]).toEqual([firstRoute, secondRoute]);
 } finally {
  rmSync(dir, { recursive: true, force: true });
 }
});

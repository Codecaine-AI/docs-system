import { mkdir, mkdtemp, realpath, rm, symlink, utimes, writeFile, copyFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";

/**
 * The staleness check over a temp checkout: a copy of spa.ts (its scan roots
 * come from its own location) beside fixture embed packages in node_modules.
 */
const EMBEDS = ["canvas", "text-measure", "sequence", "annotations"];
const REPO = join(import.meta.dir, "..", "..", "..", "..");
let temp: string;
let spawn: ReturnType<typeof spyOn<typeof Bun, "spawnSync">>;

/** Writes a file last changed at `seconds`. */
async function write(rel: string, text: string, seconds: number) {
  const path = join(temp, rel);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
  await utimes(path, seconds, seconds);
}

beforeEach(async () => {
  temp = await realpath(await mkdtemp(join(tmpdir(), "spa-freshness-")));
  spawn = spyOn(Bun, "spawnSync").mockReturnValue({ exitCode: 0 } as ReturnType<typeof Bun.spawnSync>);
  await mkdir(join(temp, "node_modules"));
  await symlink(await realpath(join(REPO, "node_modules", "effect")), join(temp, "node_modules", "effect"));
  for (const name of EMBEDS) {
    const dir = `node_modules/@codecaine-ai/${name}`;
    await write(`${dir}/package.json`, JSON.stringify({ name: `@codecaine-ai/${name}`, exports: { ".": "./src/index.ts" } }), 1000);
    await write(`${dir}/src/index.ts`, "export {};", 1000);
  }
  await write("packages/docs-workbench/web/dist/index.html", "<html></html>", 2000);
  await mkdir(join(temp, "packages/docs-workbench/src"));
  const copy = join(temp, "packages/docs-workbench/src/spa.ts");
  await copyFile(join(import.meta.dir, "..", "spa.ts"), copy);
  await utimes(copy, 1000, 1000);
});

afterEach(async () => {
  spawn.mockRestore();
  await rm(temp, { recursive: true, force: true });
});

test("a newer source in a bundled embed package rebuilds the SPA; an unchanged checkout does not", async () => {
  const { ensureSpaBuilt } = (await import(join(temp, "packages/docs-workbench/src/spa.ts"))) as typeof import("../spa");
  const built = async () => {
    spawn.mockClear();
    await ensureSpaBuilt({ mode: "serve" });
    return spawn.mock.calls.length;
  };
  expect(await built()).toBe(0);
  const rebuilds: Record<string, number> = {};
  for (const name of EMBEDS) {
    const source = `node_modules/@codecaine-ai/${name}/src/view.ts`;
    await write(source, "export {};", 3000);
    rebuilds[name] = await built();
    await utimes(join(temp, source), 1000, 1000);
  }
  expect(rebuilds).toEqual({ canvas: 1, "text-measure": 1, sequence: 1, annotations: 1 });
});

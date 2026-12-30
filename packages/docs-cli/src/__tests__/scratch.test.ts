import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { validateDocDocument } from "@codecaine-ai/docs-model/doc-schema";

let home: string;
let parent: string;
let workspace: string;

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "docs scratch 'test-"));
  parent = join(home, "kb-scratch", "draft");
  workspace = join(parent, "docs-scratch");
});
afterEach(async () => { await rm(home, { recursive: true, force: true }); });

function run(...args: string[]) {
  return Bun.spawnSync([process.execPath, join(import.meta.dir, "../index.ts"), "scratch", ...args], {
    env: { ...process.env, HOME: home }, stdout: "pipe", stderr: "pipe",
  });
}

test("creates a discoverable page beside existing files and preserves edits on reopen", async () => {
  await mkdir(parent, { recursive: true });
  await writeFile(join(parent, "notes"), "keep");
  const created = run("draft");
  expect(created.exitCode, created.stderr.toString()).toBe(0);
  const output = created.stdout.toString();
  expect(output).toContain(workspace);
  expect(output).toContain("scratch_docs capabilities");
  expect(output).toContain("CODECAINE_ENV_FILE=/dev/null");
  expect(output).toContain("docs_begin");
  const docs = join(workspace, "docs");
  const page = join(docs, "00-overview", "doc.json");
  expect(validateDocDocument(JSON.parse(await readFile(page, "utf8"))).ok).toBe(true);
  await rename(join(docs, "00-overview"), join(docs, "10-renamed"));
  const reopened = run("draft");
  expect(reopened.exitCode, reopened.stderr.toString()).toBe(0);
  expect(reopened.stdout.toString()).toContain("Reopened");
  expect(await readFile(join(parent, "notes"), "utf8")).toBe("keep");
  expect(await Bun.file(page).exists()).toBe(false);
  expect(await Bun.file(join(docs, "10-renamed", "doc.json")).exists()).toBe(true);
}, 15000);

test("rejects traversal, invalid ports and host overrides before creation", async () => {
  for (const args of [[], [".."], ["a/b"], ["/tmp"], ["draft", "--port", "8"],
    ["draft", "--serve", "--port", "65536"], ["draft", "--serve", "--host", "0.0.0.0"]]) {
    expect(run(...args).exitCode).toBe(1);
  }
  expect(await Bun.file(join(workspace, "codecaine.docs.json")).exists()).toBe(false);
}, 15000);

test("refuses unrelated folders and enclosing projects", async () => {
  await mkdir(workspace, { recursive: true });
  await writeFile(join(workspace, "notes"), "keep");
  expect(run("draft").exitCode).toBe(1);
  expect(await readdir(workspace)).toEqual(["notes"]);
  await writeFile(join(parent, "codecaine.docs.json"), '{"docsRoot":"."}');
  expect(run("draft").stderr.toString()).toContain("overlaps");
});

test("refuses links at every level and inside an existing corpus", async () => {
  const target = join(home, "outside");
  await mkdir(target);
  for (const path of [join(home, "kb-scratch"), parent, workspace]) {
    await symlink(target, path);
    expect(run("draft").exitCode).toBe(1);
    expect(await readdir(target)).toEqual([]);
    await rm(path);
    if (path !== workspace) await mkdir(path);
  }
  expect(run("draft").exitCode).toBe(0);
  await symlink(target, join(workspace, "docs", "00-overview", "assets"));
  expect(run("draft").stderr.toString()).toContain("Unsafe scratch entry");
  expect(await readdir(target)).toEqual([]);
}, 15000);

test("refuses a changed manifest without following its docsRoot", async () => {
  expect(run("draft").exitCode).toBe(0);
  const config = join(workspace, "codecaine.docs.json");
  const replacement = '{"docsRoot":"../other"}';
  await writeFile(config, replacement);
  expect(run("draft", "--serve").exitCode).toBe(1);
  expect(await readFile(config, "utf8")).toBe(replacement);
});

import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDevelopmentSnapshot, resolvePackageRoot } from "./snapshot";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

async function runGit(cwd: string, args: string[]): Promise<string> {
  const proc = Bun.spawn(["git", "-C", cwd, ...args], {
    stdout: "pipe",
    stderr: "pipe",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
  const stdout = await new Response(proc.stdout).text();
  const stderr = await new Response(proc.stderr).text();
  const code = await proc.exited;
  if (code !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${stderr}`);
  return stdout.trim();
}

async function initGitRepo(dir: string): Promise<string> {
  await runGit(dir, ["init"]);
  await runGit(dir, ["add", "."]);
  await runGit(dir, ["commit", "-m", "initial"]);
  return runGit(dir, ["rev-parse", "HEAD"]);
}

async function writePkg(dir: string, name: string, version: string): Promise<void> {
  await mkdir(join(dir, "src"), { recursive: true });
  await writeFile(join(dir, "package.json"), JSON.stringify({ name, version }, null, 2));
  await writeFile(join(dir, "src/index.ts"), `export const version = ${JSON.stringify(version)};\n`);
}

async function createWorktreeFixture() {
  const base = await mkdtemp(join(tmpdir(), "docs-mcp-snapshot-"));
  tempDirs.push(base);

  const worktreeParent = join(base, "worktrees");
  const docsRoot = join(worktreeParent, "feature-wt");
  const linkedRoot = join(base, "linked-core");

  for (const pkg of ["docs-mcp", "docs-model", "docs-server", "docs-index", "docs-workbench"]) {
    await writePkg(join(docsRoot, "packages", pkg), `@codecaine-ai/${pkg}`, "1.0.0-wt");
  }
  const docsCommit = await initGitRepo(docsRoot);

  const canvasRepo = join(linkedRoot, "canvas");
  await writePkg(join(canvasRepo, "packages/canvas"), "@codecaine-ai/canvas", "2.0.0-linked");
  const canvasCommit = await initGitRepo(canvasRepo);

  const sequenceRepo = join(linkedRoot, "sequence");
  await writePkg(join(sequenceRepo, "packages/sequence"), "@codecaine-ai/sequence", "2.0.0-linked");
  const sequenceCommit = await initGitRepo(sequenceRepo);

  const annotationsRepo = join(linkedRoot, "annotations");
  await writePkg(annotationsRepo, "@codecaine-ai/annotations", "2.0.0-linked");
  const annotationsCommit = await initGitRepo(annotationsRepo);

  const scopeDir = join(docsRoot, "node_modules/@codecaine-ai");
  await mkdir(scopeDir, { recursive: true });
  await symlink(join(canvasRepo, "packages/canvas"), join(scopeDir, "canvas"));
  await symlink(join(sequenceRepo, "packages/sequence"), join(scopeDir, "sequence"));
  await symlink(annotationsRepo, join(scopeDir, "annotations"));

  return {
    base,
    roots: { docsRoot, coreRoot: worktreeParent },
    commits: { docsCommit, canvasCommit, sequenceCommit, annotationsCommit },
    linkedPaths: {
      canvas: join(canvasRepo, "packages/canvas"),
      sequence: join(sequenceRepo, "packages/sequence"),
      annotations: annotationsRepo,
    },
  };
}

describe("snapshot resolution in out-of-core worktrees", () => {
  test("resolves docs-system and linked packages and their Git commits outside core", async () => {
    const fixture = await createWorktreeFixture();

    expect(resolvePackageRoot("docs-system/packages/docs-mcp", fixture.roots)).toBe(
      join(fixture.roots.docsRoot, "packages/docs-mcp"),
    );
    expect(resolvePackageRoot("canvas/packages/canvas", fixture.roots)).toEndWith("/linked-core/canvas/packages/canvas");
    expect(resolvePackageRoot("sequence/packages/sequence", fixture.roots)).toEndWith("/linked-core/sequence/packages/sequence");
    expect(resolvePackageRoot("annotations", fixture.roots)).toEndWith("/linked-core/annotations");

    const snapshot = await createDevelopmentSnapshot(undefined, fixture.roots);
    const pkgByPath = Object.fromEntries(snapshot.packages.map((pkg) => [pkg.path, pkg]));
    const repoByName = Object.fromEntries(snapshot.repositories.map((repo) => [repo.name, repo]));

    expect(pkgByPath["docs-system/packages/docs-mcp"]?.version).toBe("1.0.0-wt");
    expect(pkgByPath["canvas/packages/canvas"]?.version).toBe("2.0.0-linked");
    expect(pkgByPath["sequence/packages/sequence"]?.version).toBe("2.0.0-linked");
    expect(pkgByPath["annotations"]?.version).toBe("2.0.0-linked");

    expect(repoByName["docs-system"]?.commit).toBe(fixture.commits.docsCommit);
    expect(repoByName["canvas"]?.commit).toBe(fixture.commits.canvasCommit);
    expect(repoByName["sequence"]?.commit).toBe(fixture.commits.sequenceCommit);
    expect(repoByName["annotations"]?.commit).toBe(fixture.commits.annotationsCommit);
  });

  test("prefers module-resolved linked packages and Git roots over a conflicting sibling directory", async () => {
    const fixture = await createWorktreeFixture();

    // Place a conflicting sibling checkout directly beside the worktree under coreRoot.
    const conflictingCanvas = join(fixture.roots.coreRoot, "canvas");
    await writePkg(join(conflictingCanvas, "packages/canvas"), "@codecaine-ai/canvas", "0.0.1-sibling");
    const siblingCommit = await initGitRepo(conflictingCanvas);
    expect(siblingCommit).not.toBe(fixture.commits.canvasCommit);

    expect(resolvePackageRoot("canvas/packages/canvas", fixture.roots)).toEndWith("/linked-core/canvas/packages/canvas");

    const snapshot = await createDevelopmentSnapshot(undefined, fixture.roots);
    const canvasPkg = snapshot.packages.find((pkg) => pkg.path === "canvas/packages/canvas");
    const canvasRepo = snapshot.repositories.find((repo) => repo.name === "canvas");

    expect(canvasPkg?.version).toBe("2.0.0-linked");
    expect(canvasRepo?.commit).toBe(fixture.commits.canvasCommit);
  });
});

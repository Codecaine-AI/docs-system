import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkCodeLinks, codebaseWorkspace, createCodebaseIndex, createReplicaTrees, scanCodebases } from "../codebase-docs";

const ID = "ent_TESTCODEBASE00000000000001";
const AREA_ID = "ent_TESTAREA0000000000000000001";

async function sh(cwd: string, ...args: string[]) {
  const proc = Bun.spawn(["git", "-c", "user.email=test@example.test", "-c", "user.name=test", ...args], { cwd, stdout: "ignore", stderr: "pipe" });
  if ((await proc.exited) !== 0) throw new Error(await new Response(proc.stderr).text());
}

/** A workspace with a knowledge base (one Area, one Codebase entity) and the Codebase's replica, a git repo. */
async function workspace() {
  const ws = await mkdtemp(join(tmpdir(), "codebase-docs-"));
  const kb = join(ws, "knowledge-base");
  await mkdir(join(kb, "areas/apps/codebases/demo"), { recursive: true });
  await writeFile(join(kb, ".knowledge-root.json"), JSON.stringify({ kind: "knowledge-root", id: "kbr_TEST", role: "mirror" }));
  await writeFile(join(kb, "areas/apps/entity.json"), JSON.stringify({ id: AREA_ID, type: "area", title: "Apps" }));
  await writeFile(join(kb, "areas/apps/codebases/demo/entity.json"), JSON.stringify({ id: ID, type: "codebase", title: "Demo", path: "codebases/demo", defaultBranch: "main" }));
  const replica = join(ws, "codebases/demo");
  await mkdir(join(replica, "src"), { recursive: true });
  await writeFile(join(replica, "src/a.ts"), "export {};\n");
  await sh(replica, "init", "-q", "-b", "main");
  await sh(replica, "add", ".");
  await sh(replica, "commit", "-q", "-m", "first");
  // In the working tree only: the default branch does not have it.
  await writeFile(join(replica, "src/untracked.ts"), "export {};\n");
  return { ws, kb, replica };
}

describe("Codebase docs", () => {
  let fixture: Awaited<ReturnType<typeof workspace>>;
  beforeAll(async () => { fixture = await workspace(); });
  afterAll(async () => { await rm(fixture.ws, { recursive: true, force: true }); });

  test("the scan maps a Codebase id to its entity docs folder and skips entities of other types", () => {
    const scan = scanCodebases(fixture.kb);
    expect([...scan.byId.keys()]).toEqual([ID]);
    expect(scan.byId.get(ID)).toMatchObject({ entityFolder: "areas/apps/codebases/demo", docsFolder: "areas/apps/codebases/demo/docs", repoPath: "codebases/demo", defaultBranch: "main", docsRoot: null });
  });

  test("the index reuses a scan until an entity file changes, and invalidate drops it", async () => {
    const index = createCodebaseIndex();
    expect(index.lookup(fixture.kb, ID)?.title).toBe("Demo");
    const file = join(fixture.kb, "areas/apps/codebases/demo/entity.json");
    await writeFile(file, JSON.stringify({ id: ID, type: "codebase", title: "Demo Renamed!", path: "codebases/demo", defaultBranch: "main" }));
    expect(index.lookup(fixture.kb, ID)?.title).toBe("Demo Renamed!");
    await writeFile(file, JSON.stringify({ id: ID, type: "codebase", title: "Demo", path: "codebases/demo", defaultBranch: "main" }));
    index.invalidate(fixture.kb);
    expect(index.lookup(fixture.kb, ID)?.title).toBe("Demo");
    expect(index.lookup(fixture.kb, AREA_ID)).toBeUndefined();
    expect(index.forPage(fixture.kb, "areas/apps/codebases/demo/docs/guide")?.id).toBe(ID);
    expect(index.forPage(fixture.kb, "areas/apps/codebases/demo-2/docs/guide")).toBeUndefined();
  });

  test("an id in two entity folders is refused by name", async () => {
    const twin = join(fixture.kb, "areas/apps/codebases/twin");
    await mkdir(twin, { recursive: true });
    await writeFile(join(twin, "entity.json"), JSON.stringify({ id: ID, type: "codebase", title: "Twin" }));
    try {
      expect(() => createCodebaseIndex().lookup(fixture.kb, ID)).toThrow(ID);
    } finally {
      await rm(twin, { recursive: true, force: true });
    }
  });

  test("a code link resolves against the replica's default branch, not its working tree", async () => {
    const report = await checkCodeLinks(createCodebaseIndex(), createReplicaTrees(), fixture.kb, "areas/apps/codebases/demo/docs/guide", [
      { blockId: "b1", path: "src/a.ts" },
      { blockId: "b2", path: "src/" },
      { blockId: "b3", path: "src/untracked.ts" },
    ], {});
    expect(report).toMatchObject({ codebase: ID, checked: true, replica: fixture.replica, branch: "main", links: 3 });
    expect(report!.missing.map((link) => link.path)).toEqual(["src/untracked.ts"]);
  });

  test("a page outside every Codebase docs folder, or a root that is no knowledge base, is not checked here", async () => {
    const index = createCodebaseIndex(), trees = createReplicaTrees();
    expect(await checkCodeLinks(index, trees, fixture.kb, "areas/apps/notes", [{ blockId: "b", path: "x" }], {})).toBeUndefined();
    expect(await checkCodeLinks(index, trees, fixture.replica, "areas/apps/codebases/demo/docs/guide", [{ blockId: "b", path: "x" }], {})).toBeUndefined();
  });

  test("a replica this machine does not have reports the reason and no missing link", async () => {
    const report = await checkCodeLinks(createCodebaseIndex(), createReplicaTrees(), fixture.kb, "areas/apps/codebases/demo/docs/guide", [{ blockId: "b", path: "src/a.ts" }], { CODECAINE_DOCS_CODEBASE_WORKSPACE: join(fixture.ws, "elsewhere") });
    expect(report).toMatchObject({ checked: false, missing: [] });
    expect(codebaseWorkspace(fixture.kb, {})).toBe(fixture.ws);
  });
});

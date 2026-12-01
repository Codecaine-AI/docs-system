import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model";
import { createInteractionService } from "../service";

// The lookup by Codebase id (docs_capabilities codebase) and the code link check of docs_check on a Codebase page.
const ID = "ent_TESTCODEBASE00000000000001";
const AREA_ID = "ent_TESTAREA0000000000000000001";

async function sh(cwd: string, ...args: string[]) {
  const proc = Bun.spawn(["git", "-c", "user.email=test@example.test", "-c", "user.name=test", ...args], { cwd, stdout: "ignore", stderr: "pipe" });
  if ((await proc.exited) !== 0) throw new Error(await new Response(proc.stderr).text());
}

const page: DocDocument = {
  schemaVersion: 1, id: "guide", title: "Guide", root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: ["body"] },
    body: { id: "body", type: "paragraph", props: {}, children: [], text: [
      { insert: "The entry is " },
      { insert: "a.ts", attributes: { reference: { kind: "source", path: "src/a.ts" } } },
      { insert: " and the old one was " },
      { insert: "gone.ts", attributes: { reference: { kind: "source", path: "src/gone.ts" } } },
      { insert: ", and " },
      { insert: "a page", attributes: { reference: { kind: "source", path: "/Users/someone/workspace/knowledge-base/areas/apps/docs" } } },
      { insert: "." },
    ] },
  },
};

/** A workspace that holds a knowledge base (a read-only mirror copy) and the replica of its one Codebase's repo. */
async function workspace() {
  const ws = await mkdtemp(join(tmpdir(), "codebase-docs-mcp-"));
  const kb = join(ws, "knowledge-base");
  await mkdir(join(kb, "areas/apps/codebases/demo/docs/guide"), { recursive: true });
  await writeFile(join(kb, ".knowledge-root.json"), JSON.stringify({ kind: "knowledge-root", id: "kbr_TEST", role: "mirror" }));
  await writeFile(join(kb, "codecaine.docs.json"), JSON.stringify({ name: "Knowledge Base", docsRoot: ".", products: ["docs"] }));
  await writeFile(join(kb, "areas/apps/entity.json"), JSON.stringify({ id: AREA_ID, type: "area", title: "Apps" }));
  await writeFile(join(kb, "areas/apps/codebases/demo/entity.json"), JSON.stringify({ id: ID, type: "codebase", title: "Demo", path: "codebases/demo", defaultBranch: "main" }));
  await writeFile(join(kb, "areas/apps/codebases/demo/docs/guide/doc.json"), serializeDocDocument(page));
  // A page whose only code links leave the repo: an absolute path into the knowledge base and one into another repo.
  const outside: DocDocument = { ...page, id: "outside", blocks: { ...page.blocks, body: { ...page.blocks.body!, text: [
    { insert: "kb", attributes: { reference: { kind: "source", path: "/Users/someone/workspace/knowledge-base/areas/apps/docs" } } },
    { insert: " other", attributes: { reference: { kind: "source", path: "/Users/someone/workspace/codebases/other/src/x.ts" } } },
  ] } } };
  await mkdir(join(kb, "areas/apps/codebases/demo/docs/outside"), { recursive: true });
  await writeFile(join(kb, "areas/apps/codebases/demo/docs/outside/doc.json"), serializeDocDocument(outside));
  const replica = join(ws, "codebases/demo");
  await mkdir(join(replica, "src"), { recursive: true });
  await writeFile(join(replica, "src/a.ts"), "export {};\n");
  await sh(replica, "init", "-q", "-b", "main");
  await sh(replica, "add", ".");
  await sh(replica, "commit", "-q", "-m", "first");
  return { ws, kb };
}

describe("Codebase docs by id", () => {
  let service: ReturnType<typeof createInteractionService>;
  let fixture: Awaited<ReturnType<typeof workspace>>;
  beforeAll(async () => { service = createInteractionService({ judgmentEngine: null }); fixture = await workspace(); });
  afterAll(async () => { await Bun.sleep(30); service.close(); await rm(fixture.ws, { recursive: true, force: true }); });
  const call = async (name: string, args: Record<string, unknown> = {}) => (await service.call(fixture.kb, name, args)).structuredContent as Record<string, any>;

  test("docs_capabilities maps a Codebase ent_ id to the knowledge base project and the entity's docs folder", async () => {
    const index = await call("docs_capabilities", { codebase: ID });
    expect(index.ok).toBe(true);
    const project = (await service.discover(fixture.kb)).projects[0]!.id;
    expect(index.codebase).toEqual({ id: ID, title: "Demo", project, folder: "areas/apps/codebases/demo/docs", exists: true, repo: { path: "codebases/demo", default_branch: "main", url: null } });
    // The folder is a path in that project: a read works.
    expect((await call("docs_read", { project, path: `${index.codebase.folder}/guide` })).ok).toBe(true);
  });

  test("an ent_ id that is not a Codebase is refused, and the refusal names the id", async () => {
    for (const id of [AREA_ID, "ent_TESTMISSING000000000000001"]) {
      const refused = await call("docs_capabilities", { codebase: id });
      expect(refused.ok).toBe(false);
      expect(refused.detail).toContain(`${id} is not a Codebase`);
    }
    expect((await call("docs_capabilities", { codebase: "demo" })).detail).toContain("ent_ id");
  });

  test("docs_check reports a code link whose file the replica's default branch does not have", async () => {
    const { projects } = await service.discover(fixture.kb);
    const checked = await call("docs_check", { project: projects[0]!.id, path: "areas/apps/codebases/demo/docs/guide" });
    expect(checked.ok).toBe(false);
    expect(checked.code_links).toMatchObject({ codebase: ID, checked: true, replica: "codebases/demo", branch: "main", links: 3 });
    expect(checked.code_links.missing).toEqual([{ blockId: "body", path: "src/gone.ts", reason: expect.stringContaining("src/gone.ts is not on main") }]);
    expect(checked.code_links.outside.map((link: any) => link.path)).toEqual(["/Users/someone/workspace/knowledge-base/areas/apps/docs"]);
    // The reply names no path of this machine.
    expect(JSON.stringify(checked.code_links)).not.toContain(fixture.ws);
    // An alternate spelling of the page path gets the same check.
    const alternate = await call("docs_check", { project: projects[0]!.id, path: "./areas/apps/codebases/demo/docs/guide" });
    expect(alternate.code_links?.missing).toEqual(checked.code_links.missing);
  });

  test("code links that leave the repo are listed apart and never fail docs_check", async () => {
    const { projects } = await service.discover(fixture.kb);
    const checked = await call("docs_check", { project: projects[0]!.id, path: "areas/apps/codebases/demo/docs/outside" });
    expect(checked.code_links).toMatchObject({ checked: true, links: 2, missing: [] });
    expect(checked.code_links.outside).toHaveLength(2);
    expect(checked.ok).toBe(true);
  });
});

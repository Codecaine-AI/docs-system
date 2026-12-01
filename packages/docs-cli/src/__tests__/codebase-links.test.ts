import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { linksCheckCommand } from "../index";

// `docs links check` on a knowledge base: a code link on a Codebase page resolves against the Codebase's replica.
const ID = "ent_TESTCODEBASE00000000000001";
let ws: string;

async function git(cwd: string, ...args: string[]) {
  const proc = Bun.spawn(["git", "-c", "user.email=test@example.test", "-c", "user.name=test", ...args], { cwd, stdout: "ignore", stderr: "pipe" });
  if ((await proc.exited) !== 0) throw new Error(await new Response(proc.stderr).text());
}
const link = (target: string) => ({ insert: target, attributes: { reference: { kind: "source", path: target } } });

beforeAll(async () => {
  ws = await mkdtemp(path.join(os.tmpdir(), "docs-cli-codebase-"));
  const kb = path.join(ws, "knowledge-base");
  await mkdir(path.join(kb, "areas/apps/codebases/demo/docs/guide"), { recursive: true });
  await writeFile(path.join(kb, ".knowledge-root.json"), JSON.stringify({ kind: "knowledge-root", id: "kbr_TEST", role: "mirror" }));
  await writeFile(path.join(kb, "areas/apps/codebases/demo/entity.json"), JSON.stringify({ id: ID, type: "codebase", path: "codebases/demo", defaultBranch: "main" }));
  await writeFile(path.join(kb, "areas/apps/codebases/demo/docs/guide/doc.json"), JSON.stringify({
    schemaVersion: 1, id: "guide", title: "Guide", root: "root",
    blocks: { root: { id: "root", type: "paragraph", props: {}, children: ["p"] }, p: { id: "p", type: "paragraph", props: {}, children: [], text: [link("src/a.ts"), link("src/renamed.ts"), link("/Users/someone/workspace/knowledge-base/areas/apps/docs")] } },
  }));
  const replica = path.join(ws, "codebases/demo");
  await mkdir(path.join(replica, "src"), { recursive: true });
  await writeFile(path.join(replica, "src/a.ts"), "export {};\n");
  await git(replica, "init", "-q", "-b", "main");
  await git(replica, "add", ".");
  await git(replica, "commit", "-q", "-m", "first");
});
afterAll(async () => { await rm(ws, { recursive: true, force: true }); });

test("links check reports a Codebase page's code link that the replica's default branch does not have", async () => {
  const stale = await linksCheckCommand(path.join(ws, "knowledge-base"), {});
  expect(stale.map((each) => each.targetPath)).toEqual(["src/renamed.ts"]);
  expect(stale[0]!.reason).toContain("is not on main of the replica");
});

test("a replica this machine cannot read is never reported clean: each repo link says why it was not checked", async () => {
  const stale = await linksCheckCommand(path.join(ws, "knowledge-base"), { CODECAINE_DOCS_CODEBASE_WORKSPACE: path.join(ws, "nowhere") });
  expect(stale.map((each) => each.targetPath).sort()).toEqual(["src/a.ts", "src/renamed.ts"]);
  for (const each of stale) expect(each.reason).toStartWith("Not checked: ");
});

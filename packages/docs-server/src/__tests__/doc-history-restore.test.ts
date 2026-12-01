import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";

import { getBacklinksDb } from "../backlinks-cache";
import { listDocVersions } from "../doc-history";
import { seedDocHistory } from "../seed-doc-history";
import { createDocsRoutes } from "../routes";
import { createDocsStore } from "../store";
import { pageHash } from "./fixtures/page-hash";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

function guide(text: string): DocDocument {
  return {
    schemaVersion: 1, id: "guide", title: "Guide", root: "root", blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["p"] },
      p: { id: "p", type: "paragraph", props: {}, children: [], text: [{ insert: text }] },
    },
  };
}

async function setup(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "doc-history-restore-")); roots.push(root);
  await mkdir(join(root, "guide"));
  await writeFile(join(root, "guide/doc.json"), serializeDocDocument(guide("The command saves the file.")));
  await getBacklinksDb(root);
  return root;
}

const edit = (text: string) => ({ type: "updateBlock" as const, blockId: "p", text: [{ insert: text }] });
const page = (root: string) => readFile(join(root, "guide", "doc.json"));

test("restore writes an old version as a new version over HTTP, and every version stays", async () => {
  const root = await setup();
  expect((await seedDocHistory(root)).seeded).toEqual(["guide"]);
  const original = await page(root);
  const store = createDocsStore(root);
  await store.applyDocOps("guide", [edit("Second text.")], await pageHash(root, "guide"));
  const app = createDocsRoutes(store);

  const listed = await (await app.handle(new Request("http://docs/api/history?path=guide"))).json() as { versions: Array<{ version: number; hash: string; writer: string; live: boolean }> };
  expect(listed.versions.map((v) => [v.version, v.writer, v.live])).toEqual([[2, "docs-server", true], [1, "seed", false]]);

  const restored = await app.handle(new Request("http://docs/api/history/restore", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: "guide", hash: sha(original), expected_hash: await pageHash(root, "guide") }),
  }));
  expect(restored.status).toBe(200);
  expect(await page(root)).toEqual(original);
  const versions = await listDocVersions(root, "guide");
  expect(versions.map((v) => v.writer)).toEqual(["seed", "docs-server", "restore"]);
  expect(versions[2]!.hash).toBe(sha(original));

  // A second seed changes nothing.
  expect((await seedDocHistory(root)).seeded).toEqual([]);
  expect(await listDocVersions(root, "guide")).toHaveLength(3);
});

import { afterEach, expect, spyOn, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { serializeDocDocument, type DocDocument } from "@codecaine-ai/docs-model/doc-schema";
import { checkDocsPath } from "@codecaine-ai/docs-index/safe-path";

import { getBacklinksDb } from "../backlinks-cache";
import { listDocVersions, readDocVersionBytes, recordDocVersion, recordMovedPages } from "../doc-history";
import { seedDocHistory } from "../seed-doc-history";
import { createDocsStore } from "../store";
import { manageFiles } from "../manage-files";
import { pageHash } from "./fixtures/page-hash";

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

const sha = (bytes: string | Buffer) => createHash("sha256").update(bytes).digest("hex");

function guide(text = "The command saves the file."): DocDocument {
  return {
    schemaVersion: 1, id: "guide", title: "Guide", root: "root", blocks: {
      root: { id: "root", type: "paragraph", props: {}, children: ["p"] },
      p: { id: "p", type: "paragraph", props: {}, children: [], text: [{ insert: text }] },
    },
  };
}

async function setup(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "doc-history-")); roots.push(root);
  await mkdir(join(root, "guide"));
  await writeFile(join(root, "guide/doc.json"), serializeDocDocument(guide()));
  await getBacklinksDb(root);
  return root;
}

const edit = (text: string) => ({ type: "updateBlock" as const, blockId: "p", text: [{ insert: text }] });
const page = (root: string, path = "guide") => readFile(join(root, path, "doc.json"));

test("a save records its version, with writer, ops and the bytes it replaced, before it returns", async () => {
  const root = await setup();
  const original = await page(root);
  const saved = await createDocsStore(root).applyDocOps("guide", [edit("The command reads the file.")], await pageHash(root, "guide"), "s1");
  expect(saved.ok).toBe(true);

  const live = await page(root);
  const versions = await listDocVersions(root, "guide");
  // The page had no history: the bytes it replaced come first, then the save.
  expect(versions.map((v) => [v.writer, v.hash, v.prevHash])).toEqual([
    ["recovered", sha(original), null],
    ["session s1", sha(live), sha(original)],
  ]);
  expect(versions[1]!.ops).toEqual([edit("The command reads the file.")]);
  expect(await readFile(join(root, ".doc-history/blobs", sha(live).slice(0, 2), sha(live)))).toEqual(live);
});

test("a failed history write fails the save with a log line and leaves the page as it was", async () => {
  const root = await setup();
  const before = await page(root);
  // A file where the history folder must be: every history write fails.
  await writeFile(join(root, ".doc-history"), "not a folder");
  const logged = spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const saved = await createDocsStore(root).applyDocOps("guide", [edit("Lost edit.")], await pageHash(root, "guide"));
    expect(saved).toMatchObject({ ok: false, status: 500 });
    expect(logged.mock.calls.some(([line]) => String(line).includes("[docs-history]") && String(line).includes("guide"))).toBe(true);
  } finally {
    logged.mockRestore();
  }
  expect(await page(root)).toEqual(before);
});

test("a save cut between its history write and its page write leaves the page, and the next save records the truth", async () => {
  const root = await setup();
  await seedDocHistory(root);
  const original = await page(root);
  const child = Bun.spawn(
    ["bun", join(import.meta.dir, "fixtures/crash-at-doc-write.ts"), root, "save", "guide", JSON.stringify([edit("Cut edit.")]), await pageHash(root, "guide")],
    { stdout: "pipe", stderr: "pipe" },
  );
  expect(await child.exited).not.toBe(0);
  expect(child.signalCode).toBe("SIGKILL");
  // The page never changed; the history holds the version of the cut save.
  expect(await page(root)).toEqual(original);
  expect((await listDocVersions(root, "guide")).map((v) => v.writer)).toEqual(["seed", "docs-server"]);

  const saved = await createDocsStore(root).applyDocOps("guide", [edit("Next edit.")], await pageHash(root, "guide"));
  expect(saved.ok).toBe(true);
  const versions = await listDocVersions(root, "guide");
  expect(versions.map((v) => v.writer)).toEqual(["seed", "docs-server", "recovered", "docs-server"]);
  // The chain names the bytes the save really replaced: the original, not the cut version.
  expect(versions[2]!.hash).toBe(sha(original));
  expect(versions[3]!.prevHash).toBe(sha(original));
  expect(versions[3]!.hash).toBe(sha(await page(root)));
});

test("a torn last history line is skipped and the next record starts on its own line", async () => {
  const root = await setup();
  await seedDocHistory(root);
  await writeFile(join(root, ".doc-history/pages/guide/versions.jsonl"), `${await readFile(join(root, ".doc-history/pages/guide/versions.jsonl"), "utf8")}{"path":"guide","ha`);
  const saved = await createDocsStore(root).applyDocOps("guide", [edit("After the tear.")], await pageHash(root, "guide"));
  expect(saved.ok).toBe(true);
  expect((await listDocVersions(root, "guide")).map((v) => v.writer)).toEqual(["seed", "docs-server"]);
});

test("a page move records the moved page at its new path before the rename", async () => {
  const root = await setup();
  const bytes = await page(root);
  const preview = await manageFiles(root, { kind: "page", path: "guide", to: "moved/guide", expected_hash: await pageHash(root, "guide") });
  const applied = await manageFiles(root, { kind: "page", path: "guide", to: "moved/guide", expected_hash: await pageHash(root, "guide"), preview: false, expected_tree_hash: preview.tree_hash as string });
  expect(applied.ok).toBe(true);
  const versions = await listDocVersions(root, "moved/guide");
  expect(versions.at(-1)).toMatchObject({ hash: sha(bytes), ops: null });
});

test(".doc-history is never part of the docs project", async () => {
  const root = await setup();
  await seedDocHistory(root);
  const tree = await createDocsStore(root).tree();
  expect(JSON.stringify(tree)).not.toContain(".doc-history");
  for (const path of [".doc-history/pages/guide/versions.jsonl", "guide/.doc-history/x", ".DOC-HISTORY/blobs"]) {
    expect(checkDocsPath(root, path, "write")).toMatchObject({ ok: false, status: 403 });
  }
});

test("the history format is the contract knowledge-system writes too: the same literal case", async () => {
  const root = await mkdtemp(join(tmpdir(), "doc-history-contract-")); roots.push(root);
  await recordDocVersion(root, "sessions/demo/10-align", '{"x":1}\n', { writer: "seed", now: new Date("2026-12-02T14:05:11.000Z") });
  const hash = "bb157861a164e35cdde9d726b0af9ce2765a8f530c35d9e45732b94ee65e9557";
  expect(await readFile(join(root, ".doc-history/blobs/bb", hash), "utf8")).toBe('{"x":1}\n');
  expect(await readFile(join(root, ".doc-history/pages/sessions/demo/10-align/versions.jsonl"), "utf8")).toBe(
    `{"path":"sessions/demo/10-align","hash":"${hash}","at":"2026-12-02T14:05:11.000Z","writer":"seed","ops":null,"prevHash":null}\n`,
  );
});

test("a symbolic link planted in .doc-history is refused: no save writes, and no restore reads, outside the root", async () => {
  const root = await setup();
  const outside = await mkdtemp(join(tmpdir(), "doc-history-outside-")); roots.push(outside);
  await mkdir(join(root, ".doc-history"));
  await symlink(outside, join(root, ".doc-history", "pages"));
  const before = await page(root);
  const logged = spyOn(console, "error").mockImplementation(() => undefined);
  try {
    const saved = await createDocsStore(root).applyDocOps("guide", [edit("Through the link.")], await pageHash(root, "guide"));
    expect(saved).toMatchObject({ ok: false, status: 500 });
  } finally {
    logged.mockRestore();
  }
  expect(await readdir(outside)).toEqual([]);
  expect(await page(root)).toEqual(before);

  // A blob that is a link to a file outside reads as no stored bytes.
  await writeFile(join(outside, "secret"), "outside bytes");
  const hash = "a".repeat(64);
  await mkdir(join(root, ".doc-history/blobs/aa"), { recursive: true });
  await symlink(join(outside, "secret"), join(root, ".doc-history/blobs/aa", hash));
  expect(await readDocVersionBytes(root, hash)).toBeNull();
});

test("a move refused for an excluded child page records nothing in the history", async () => {
  const root = await setup();
  await mkdir(join(root, "guide/secret"));
  await writeFile(join(root, "guide/secret/doc.json"), serializeDocDocument(guide("Frozen text.")));
  await writeFile(join(root, "codecaine.docs.json"), JSON.stringify({ name: "kb", docsRoot: ".", exclude: ["guide/secret/**"] }));
  const moved = await createDocsStore(root).moveDoc("guide", "moved");
  expect(moved.ok).toBe(false);
  expect(await listDocVersions(root, "moved/secret")).toEqual([]);
  expect(await listDocVersions(root, "moved")).toEqual([]);
});

test("a move of a page into itself changes nothing", async () => {
  const root = await setup();
  const moved = await createDocsStore(root).moveDoc("guide", "guide/sub/new");
  expect(await readdir(join(root, "guide"))).toEqual(["doc.json"]);
  expect(await listDocVersions(root, "guide/sub/new")).toEqual([]);
  expect(moved).toMatchObject({ ok: false, status: 400 });
});

test("a moved source outside the docs root is never copied into the history", async () => {
  const root = await setup();
  const outside = await mkdtemp(join(tmpdir(), "doc-history-source-")); roots.push(outside);
  await mkdir(join(outside, "page"));
  await writeFile(join(outside, "page/doc.json"), serializeDocDocument(guide("Outside text.")));
  expect(await recordMovedPages(root, join(outside, "page"), join(root, "landed"))).toBe(0);
  expect(await listDocVersions(root, "landed")).toEqual([]);
});

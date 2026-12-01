import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, readlink, realpath, rename, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { manageFiles, restoreManagedFiles, type ManageFilesInput } from "../manage-files";
import { withPathLock } from "../path-mutex";

/**
 * A corpus with symbolic links in one folder (as a Session's outputs/ring-model/assets/ links into ../../ring-cad/).
 * Links are never followed: an operation refuses only a link it would read or change, and leaves every other link
 * and its target as they are.
 */

let root: string;
const page = (id: string, blocks: Record<string, Record<string, unknown>> = {}) => JSON.stringify({
  schemaVersion: 1, id, title: id, root: "root",
  blocks: {
    root: { id: "root", type: "paragraph", props: {}, children: Object.keys(blocks) },
    ...Object.fromEntries(Object.entries(blocks).map(([id, block]) => [id, { id, children: [], props: {}, ...block }])),
  },
});
const image = (src: string) => ({ type: "image", props: { src } });
const docLink = (path: string) => ({ type: "paragraph", text: [{ insert: path, attributes: { reference: { kind: "doc", path } } }] });
const write = async (path: string, body: string) => {
  await mkdir(join(root, dirname(path)), { recursive: true });
  await writeFile(join(root, path), body);
};
const link = async (path: string, target: string) => {
  await mkdir(join(root, dirname(path)), { recursive: true });
  await symlink(target, join(root, path));
};
const sha = async (path: string) => createHash("sha256").update(await readFile(join(root, path))).digest("hex");
/** Every corpus entry: a file's text, a link's stored target. Service-owned folders are left out. */
async function tree(dir = ""): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of await readdir(join(root, dir), { withFileTypes: true })) {
    const path = dir ? `${dir}/${entry.name}` : entry.name;
    if (!dir && [".changesets", ".index", ".doc-history"].includes(entry.name)) continue;
    if (entry.isSymbolicLink()) out[path] = `link -> ${await readlink(join(root, path))}`;
    else if (entry.isDirectory()) Object.assign(out, await tree(path));
    else out[path] = await readFile(join(root, path), "utf8");
  }
  return out;
}
async function apply(input: Omit<ManageFilesInput, "expected_hash">) {
  const args = { ...input, expected_hash: await sha(input.kind === "asset" ? input.path : `${input.path}/doc.json`) };
  const preview = await manageFiles(root, args);
  if (!preview.ok) return preview;
  return manageFiles(root, { ...args, preview: false, expected_tree_hash: preview.tree_hash });
}

beforeEach(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), "manage-files-links-")));
  await write("cad/doc.json", page("cad"));
  await write("cad/a.step", "solid a");
  await write("cad/concept/c.png", "concept png");
  await write("ring/doc.json", page("ring"));
  await link("ring/assets/files/a.step", "../../../cad/a.step");
  await link("ring/assets/concept", "../../cad/concept");
  await write("page/doc.json", page("page"));
  await write("page/assets/images/p.png", "p");
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

const LINKS_ELSEWHERE = {
  "ring/assets/files/a.step": "link -> ../../../cad/a.step",
  "ring/assets/concept": "link -> ../../cad/concept",
  "cad/a.step": "solid a",
  "cad/concept/c.png": "concept png",
};

test.each([
  ["delete", { kind: "page", path: "page", recursive: true }, { "page/doc.json": undefined }],
  ["move", { kind: "page", path: "page", to: "moved/page" }, { "page/doc.json": undefined, "moved/page/doc.json": page("page") }],
] as const)("a page %s applies, and restores, while links elsewhere stay untouched", async (_name, input, changed) => {
  const before = await tree();
  const applied = await apply(input);
  expect(applied).toMatchObject({ ok: true, applied: true });
  const after = await tree();
  for (const [path, body] of Object.entries(changed)) expect(after[path]).toBe(body);
  expect(after).toMatchObject(LINKS_ELSEWHERE);

  const preview = await restoreManagedFiles(root, applied.tree_change_id);
  expect(preview).toMatchObject({ ok: true, preview: true });
  expect(await restoreManagedFiles(root, applied.tree_change_id, false, preview.tree_hash)).toMatchObject({ ok: true, restored: true });
  expect(await tree()).toEqual(before);
});

test.each([
  ["a file link inside the deleted page", "page/assets/files/l.step", "../../../cad/a.step", { kind: "page", path: "page", recursive: true }],
  ["a folder link inside the moved page", "page/assets/concept", "../../cad/concept", { kind: "page", path: "page", to: "moved/page" }],
  // Its references cannot be read without following it, so it may reach the moving page.
  ["a linked page file elsewhere, for a move", "ring/child/doc.json", "../../cad/doc.json", { kind: "page", path: "page", to: "moved/page" }],
] as const)("%s refuses and changes nothing", async (_name, path, target, input) => {
  await link(path, target);
  const before = await tree();
  const refused = await apply(input);
  expect(refused).toMatchObject({ ok: false, status: 400, detail: `Symbolic links are unsupported for corpus management: ${path}`, links: [path] });
  expect(await tree()).toEqual(before);
});

const linkRefused = (path: string) => ({ ok: false, status: 400, detail: `Symbolic links are unsupported for corpus management: ${path}`, links: [path] });
/** A restore as a caller runs it: the preview, then the apply with the preview's tree_hash. */
async function restore(id: string) {
  const preview = await restoreManagedFiles(root, id);
  if (!preview.ok) return preview;
  return restoreManagedFiles(root, id, false, preview.tree_hash);
}

// A link that took the place of a folder above a path the restore writes. Following it would put the restored files
// into the link's target, so each refuses before any read or write.
test.each([
  ["a page move, with a link above the original path", "a",
    async () => { await write("a/b/page/doc.json", page("deep")); return apply({ kind: "page", path: "a/b/page", to: "moved/page" }); },
    async () => { await rm(join(root, "a"), { recursive: true }); await link("a", "cad"); }],
  ["a page move, with a link at the moved path's folder", "moved",
    () => apply({ kind: "page", path: "page", to: "moved/page" }),
    async () => { await mkdir(join(root, "archive")); await rename(join(root, "moved"), join(root, "archive/moved")); await link("moved", "archive/moved"); }],
  ["a page move, with a link at the moved path itself", "moved/page",
    () => apply({ kind: "page", path: "page", to: "moved/page" }),
    // Its target holds other bytes: the link refuses before any hash would follow it to them.
    async () => { await write("real_moved/doc.json", page("real")); await rm(join(root, "moved/page"), { recursive: true }); await link("moved/page", "../real_moved"); }],
  ["an asset delete, with a link at the asset's folder", "page/assets/images",
    () => apply({ kind: "asset", path: "page/assets/images/p.png" }),
    async () => { await rm(join(root, "page/assets/images"), { recursive: true }); await link("page/assets/images", "../../cad/concept"); }],
  ["a title change, with a link at the page folder", "page",
    () => apply({ kind: "title", path: "page", title: "Renamed" }),
    async () => { await rename(join(root, "page"), join(root, "other")); await link("page", "other"); }],
  ["an asset move, with a link at the folder of a rewritten referrer", "other",
    async () => {
      await write("dest/doc.json", page("dest"));
      await write("other/doc.json", page("other", { img: image("../page/assets/images/p.png") }));
      return apply({ kind: "asset", path: "page/assets/images/p.png", to: "dest/assets/images/p.png" });
    },
    async () => { await mkdir(join(root, "deep/nested"), { recursive: true }); await rename(join(root, "other"), join(root, "deep/nested/real_other")); await link("other", "deep/nested/real_other"); }],
] as const)("restoring %s refuses and changes nothing", async (_name, at, change, relink) => {
  const applied = await change();
  expect(applied).toMatchObject({ ok: true, applied: true });
  await relink();
  const before = await tree();
  expect(await restore(applied.tree_change_id)).toMatchObject(linkRefused(at));
  // The link and every file of its target are as they were.
  expect(await tree()).toEqual(before);
});

test("a link made above the destination while the apply waits for a referrer's lock refuses and changes nothing", async () => {
  await write("overview/doc.json", page("overview", { to: docLink("page") }));
  const args = { kind: "page" as const, path: "page", to: "section/moved", expected_hash: await sha("page/doc.json") };
  const preview = await manageFiles(root, args);
  expect(preview).toMatchObject({ ok: true, preview: true });
  // The apply reads expected_tree_hash once its checks before the locks are done, right before it takes them.
  let reachedLocks!: () => void;
  const atLocks = new Promise<void>((resolve) => { reachedLocks = resolve; });
  const input = { ...args, preview: false, get expected_tree_hash() { reachedLocks(); return preview.tree_hash; } };
  let applying!: Promise<Record<string, any>>, before!: Record<string, string>;
  // Hold the referrer's lock the way a normal edit does, and make the link while the apply waits behind it.
  await withPathLock(join(root, "overview/doc.json"), async () => {
    applying = manageFiles(root, input);
    await atLocks;
    await link("section", "cad");
    before = await tree();
  });
  expect(await applying).toMatchObject(linkRefused("section"));
  expect(await tree()).toEqual(before);
});

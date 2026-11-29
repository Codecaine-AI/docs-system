import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { manageFiles, restoreManagedFiles, type ManageFilesInput } from "../manage-files";

/**
 * A corpus with symbolic links in one folder (as a Session's outputs/ring-model/assets/ links into ../../ring-cad/).
 * Links are never followed: an operation refuses only a link it would read or change, and leaves every other link
 * and its target as they are.
 */

let root: string;
const page = (id: string) => JSON.stringify({ schemaVersion: 1, id, title: id, root: "root", blocks: { root: { id: "root", type: "paragraph", props: {}, children: [] } } });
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
    if (!dir && [".changesets", ".index"].includes(entry.name)) continue;
    if (entry.isSymbolicLink()) out[path] = `link -> ${await readlink(join(root, path))}`;
    else if (entry.isDirectory()) Object.assign(out, await tree(path));
    else out[path] = await readFile(join(root, path), "utf8");
  }
  return out;
}
async function apply(input: Omit<ManageFilesInput, "expected_hash">) {
  const args = { ...input, expected_hash: await sha(`${input.path}/doc.json`) };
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

import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { projectToMarkdown, type DocBlock, type DocDocument } from "@codecaine-ai/docs-model";
import { applyDocOpsToBundle, loadDocBundle } from "@codecaine-ai/docs-server";
import { HtmlBlock } from "../packages/docs-viewer/src/components/rich-text/html";
import { VideoBlock } from "../packages/docs-viewer/src/components/rich-text/VideoDocsBlock";
import { mountComponent } from "../packages/docs-viewer/src/effect-ui/testing/mount";
import { stringProp } from "../packages/docs-viewer/src/render/descriptor-helpers";
import { planPage, prepareCopies } from "./cleanup-inline-visuals";

let scratch: string;
let source: string;
beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), "docs-cleanup-test-"));
  source = join(scratch, "source");
  await mkdir(source);
});
afterEach(async () => { await rm(scratch, { recursive: true, force: true }); });

const src = "./assets/videos/demo.mp4";
const block = (id: string, type: DocBlock["type"], props: DocBlock["props"]): DocBlock => ({ id, type, props, children: [] });
function page(...blocks: DocBlock[]): DocDocument {
  return {
    schemaVersion: 1, id: "example", title: "Example", root: "root",
    blocks: {
      root: { ...block("root", "paragraph", {}), children: ["heading", "body"] },
      // An ordinary normalized save would remove this heading. Cleanup must not.
      heading: { ...block("heading", "heading", { level: 1 }), text: [{ insert: "Example" }] },
      body: { ...block("body", "paragraph", {}), text: [{ insert: "Earlier unrelated edit." }], children: blocks.map(b => b.id) },
      ...Object.fromEntries(blocks.map(b => [b.id, b])),
    },
  };
}

const sample = page(
  block("drawing", "html", { html: "<h1>Routes</h1><p>Two exits</p>", title: "Routes", caption: "Routes", height: 240 }),
  block("blank", "html", { html: "<p>Only text</p>", title: " \n", caption: "" }),
  block("player", "video", { src, title: "Demo", caption: "Demo" }),
  block("clip", "video", { src, title: " ", caption: "Keep this caption" }),
  block("other", "html", { html: "<p>Note</p>", title: "Explanation", caption: "One caption" }),
);

async function seed(folder = "guide", value: unknown = sample) {
  const dir = join(source, folder);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "doc.json"), JSON.stringify(value));
}

const prepare = () => Effect.runPromise(prepareCopies("example-project", source, scratch));
async function load(root: string, path: string) {
  const read = await loadDocBundle(root, path);
  if ("error" in read) throw new Error(read.error.detail);
  return read;
}
async function otherEdit(root: string, copy: string) {
  const { docHash } = await load(root, copy);
  const edited = await applyDocOpsToBundle(root, copy, [
    { type: "updateBlock", blockId: "body", text: [{ insert: "Later unrelated edit." }] },
    { type: "updateBlock", blockId: "player", props: { caption: "Edited caption" } },
  ], docHash, undefined, { normalize: false });
  if (!edited.ok) throw new Error(edited.detail);
  return edited.hash;
}

async function rendered(doc: DocDocument) {
  const html = doc.blocks.drawing!;
  const video = doc.blocks.player!;
  const drawing = await mountComponent(HtmlBlock, { html: stringProp(html, "html")!, title: stringProp(html, "title") });
  const player = await mountComponent(VideoBlock, {
    id: video.id, src: stringProp(video, "src"), title: stringProp(video, "title"), caption: stringProp(video, "caption"),
  });
  try {
    return {
      frame: drawing.container.querySelector("iframe")?.title,
      player: player.container.querySelector("video")?.getAttribute("aria-label"),
      caption: player.container.querySelector("figcaption")?.textContent,
    };
  } finally {
    await drawing.unmount();
    await player.unmount();
  }
}

test("JSON null removes only retired fields, keeps rendered names, rescans to zero and undoes by result hash", async () => {
  await seed();
  const { directory, root, edits } = await prepare();
  expect(edits).toHaveLength(1);
  const { copy, apply } = edits[0]!;
  const before = await load(root, copy);
  const file = join(directory, "plan.json");
  expect((await stat(directory)).mode & 0o077).toBe(0);
  expect((await stat(file)).mode & 0o077).toBe(0);
  const plan = JSON.parse(await readFile(file, "utf8"));
  expect(plan.project).toBe("example-project");
  expect(plan.pages[0]).toMatchObject({
    path: "guide/doc.json", id: "example", expected_hash: before.docHash,
    ops: [
      { type: "updateBlock", blockId: "drawing", props: { title: null, caption: null } },
      { type: "updateBlock", blockId: "blank", props: { title: null, caption: null } },
      { type: "updateBlock", blockId: "player", props: { title: null } },
      { type: "updateBlock", blockId: "clip", props: { title: null } },
    ],
  });
  expect(plan.pages[0].inverse).toEqual([
    { type: "updateBlock", blockId: "clip", props: { title: " " } },
    { type: "updateBlock", blockId: "player", props: { title: "Demo" } },
    { type: "updateBlock", blockId: "blank", props: { title: " \n", caption: "" } },
    { type: "updateBlock", blockId: "drawing", props: { title: "Routes", caption: "Routes" } },
  ]);
  const { undo, resultHash } = await Effect.runPromise(apply);
  const after = await load(root, copy);
  expect(after.docHash).toBe(resultHash);
  expect(after.docHash).not.toBe(before.docHash);
  const expected = structuredClone(sample);
  for (const id of ["drawing", "blank", "player", "clip"]) delete expected.blocks[id]!.props.title;
  for (const id of ["drawing", "blank"]) delete expected.blocks[id]!.props.caption;
  expect(JSON.parse(after.raw)).toEqual(expected);
  expect(planPage(after.document).ops).toEqual([]);
  // Markdown now exposes the saved labels. Only the redundant labels in
  // this explicit cleanup plan disappear. The drawing and caption remain.
  const originalMarkdown = projectToMarkdown(before.document);
  expect(originalMarkdown).toContain("> **HTML: Routes** — Routes");
  expect(originalMarkdown).toContain("> **Video: Demo** — ./assets/videos/demo.mp4 — Demo");
  expect(projectToMarkdown(after.document)).toBe(originalMarkdown
    .replace("> **HTML: Routes** — Routes", "> **HTML**")
    .replace("> **Video: Demo**", "> **Video**"));
  const names = await rendered(before.document);
  expect(names).toEqual({ frame: "Routes", player: "Demo", caption: "Demo" });
  expect(await rendered(after.document)).toEqual(names);
  expect((await Effect.runPromise(undo)).restoredHash).toBe(before.docHash);
  expect(JSON.parse((await load(root, copy)).raw)).toEqual(sample);
});

test("keeps unique names, ambiguous duplicates, URL card labels, invalid values and unrelated fields", () => {
  const plan = planPage(page(
    block("only", "video", { src, title: "Explanation" }),
    block("url", "video", { url: "https://vimeo.com/123", title: "Demo", caption: "Demo" }),
    block("both", "video", { src, url: "https://example.com/", title: "Demo", caption: "Demo" }),
    block("near", "video", { src, title: "Demo ", caption: "Demo" }),
    block("invalid", "video", { src, title: null }),
    block("unproven", "html", { html: "<p>Different</p>", title: "Same", caption: "Same" }),
    block("conflict", "html", { html: '<h1>Map</h1><svg aria-label="Other"></svg>', title: "Map" }),
    block("hidden", "html", { html: "<h1 hidden>Map</h1>", caption: "Map" }),
    block("script", "html", { html: "<script>/*Map*/</script>", caption: "Map", allowScripts: true }),
    block("collapsed", "html", { html: "<h1>Bus  map</h1>", title: "Bus  map" }),
    block("app", "app-embed", { title: "", app: "demo" }),
    block("grid", "image-grid", { images: [{ title: "", caption: "", src }] }),
  ));
  expect(plan.fields.filter(f => f.action === "kept").map(f => f.blockId)).toEqual(["only"]);
  expect(plan.fields.filter(f => f.action === "ambiguous")).toHaveLength(10);
  expect(plan.ops).toEqual([]);
  expect(plan.inverse).toEqual([]);
});

test("scans active bundles only, respects project exclusions and never copies or edits source history or assets", async () => {
  await writeFile(join(source, "codecaine.docs.json"), JSON.stringify({ docsRoot: ".", exclude: ["ignored/**"] }));
  await seed("");
  await seed("guide/nested");
  const ignored = ["assets", ".doc-history", "guide/history", "ignored", ".drafts", "outputs", "files"];
  for (const dir of ignored) await seed(dir);
  await symlink(join(source, "assets"), join(source, "linked"));
  await seed("invalid", { ...sample, root: "missing" });
  await seed("lossy", { ...sample, extra: "Would be discarded by a save" });
  const tree = async () => Promise.all((await readdir(source, { recursive: true, withFileTypes: true }))
    .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name)).sort()
    .map(async path => [path, (await stat(path)).mtimeMs, await readFile(path, "utf8")]));
  const before = await tree();
  const { directory, rehearse } = await prepare();
  const report = await Effect.runPromise(rehearse);
  expect(report).toMatchObject({ scanned: 4, skipped: 1, restoredPages: 2 });
  expect(report.totals["html.title"]).toEqual({ found: 9, remove: 4, kept: 2, ambiguous: 3 });
  expect(report.totals["html.caption"]).toEqual({ found: 9, remove: 4, kept: 2, ambiguous: 3 });
  expect(report.totals["video.title"]).toEqual({ found: 6, remove: 4, kept: 0, ambiguous: 2 });
  expect(await tree()).toEqual(before);
  const result = JSON.parse(await readFile(join(directory, "result.json"), "utf8"));
  expect(result.receipts.map((r: { path: string }) => r.path).sort()).toEqual(["doc.json", "guide/nested/doc.json"]);
  await expect(Effect.runPromise(prepareCopies("project", source, join(source, "linked")))).rejects.toThrow("separate");
});

test("a changed copy stops the batch, and the Docs write itself also refuses a stale hash", async () => {
  await seed("a");
  await seed("b");
  const { directory, root, edits, rehearse } = await prepare();
  const first = edits[0]!.copy;
  const before = await load(root, first);
  const laterHash = await otherEdit(root, first);
  await expect(Effect.runPromise(rehearse)).rejects.toThrow("apply conflict");
  expect(await readFile(join(directory, "stopped.json"), "utf8")).toContain("copy changed since planning");
  const stale = await applyDocOpsToBundle(root, first, planPage(before.document).ops, before.docHash);
  expect(stale).toMatchObject({ ok: false, status: 409, current_hash: laterHash });
  expect((await load(root, first)).docHash).toBe(laterHash);
  expect((await load(root, edits[1]!.copy)).raw).toBe(before.raw);
});

test("undo refuses a later revision and preserves unrelated edits on the same and other blocks", async () => {
  await seed();
  const { root, edits } = await prepare();
  const { copy, apply } = edits[0]!;
  const { undo } = await Effect.runPromise(apply);
  const edited = await otherEdit(root, copy);
  await expect(Effect.runPromise(undo)).rejects.toThrow("undo refused (409)");
  const after = await load(root, copy);
  expect(after.docHash).toBe(edited);
  expect(after.document.blocks.player!.props).toEqual({ src, caption: "Edited caption" });
  expect(after.document.blocks.body!.text).toEqual([{ insert: "Later unrelated edit." }]);
});

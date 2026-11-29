import { mkdtemp, mkdir, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "bun:test";
import { readDocAsset, STALE_UPLOAD_TEMP_MS, uploadDocAsset, uploadDocVideoAsset } from "../assets";
import { listManagedAssets } from "../manage-files";
import { MAX_VIDEO_ASSET_BYTES } from "../confine";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });
async function page() {
  const root = await mkdtemp(join(tmpdir(), "docs-upload-stream-"));
  roots.push(root);
  await mkdir(join(root, "page"), { recursive: true });
  await writeFile(join(root, "page/doc.json"), JSON.stringify({ schemaVersion: 1, id: "page", title: "Page", root: "r", blocks: { r: { id: "r", type: "paragraph", props: {}, children: [] } } }));
  return root;
}
/** A streamed upload input that declares no size, as a raw request body does without Content-Length. */
const streamed = (name: string, type: string, stream: () => ReadableStream<Uint8Array>) =>
  ({ bundlePath: "page", file: { name, type, size: 0, arrayBuffer: () => new Response(stream()).arrayBuffer(), stream } });
const files = (root: string, sub: string) => readdir(join(root, "page/assets", sub)).catch(() => [] as string[]);

test("a video stream past 64 MiB is refused with 413 and leaves no partial or temp file", async () => {
  const root = await page();
  const chunk = new Uint8Array(1024 * 1024);
  let sent = 0;
  const result = await uploadDocVideoAsset(root, streamed("long.mp4", "video/mp4", () => new ReadableStream({
    pull(controller) { if (sent > MAX_VIDEO_ASSET_BYTES) controller.close(); else { sent += chunk.byteLength; controller.enqueue(chunk); } },
  })));
  expect(result).toMatchObject({ ok: false, status: 413 });
  expect(await files(root, "videos")).toEqual([]);
});

test("a stream that fails partway leaves no partial or temp file, and a later upload takes the name", async () => {
  const root = await page();
  const failing = () => new ReadableStream<Uint8Array>({
    start(controller) { controller.enqueue(new Uint8Array([1, 2, 3])); controller.error(new Error("connection reset")); },
  });
  await expect(uploadDocAsset(root, streamed("shot.png", "image/png", failing))).rejects.toThrow("connection reset");
  expect(await files(root, "images")).toEqual([]);
  const whole = () => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([7, 8])); controller.close(); } });
  const result = await uploadDocAsset(root, streamed("shot.png", "image/png", whole));
  expect(result).toMatchObject({ ok: true, response: { src: "./assets/images/shot.png", size: 2 } });
  expect(await files(root, "images")).toEqual(["shot.png"]);
});

test("an upload removes stale upload temps from its folder and keeps fresh ones", async () => {
  const root = await page();
  const dir = join(root, "page/assets/images");
  await mkdir(dir, { recursive: true });
  const stale = "moved.png.tmp-0f2b6c1e-4d5a-4b7e-9c3d-1a2b3c4d5e6f";
  const fresh = "live.png.tmp-1f2b6c1e-4d5a-4b7e-9c3d-1a2b3c4d5e6f";
  await writeFile(join(dir, stale), new Uint8Array([1, 2, 3]));
  await writeFile(join(dir, fresh), new Uint8Array([4]));
  const old = new Date(Date.now() - STALE_UPLOAD_TEMP_MS - 60_000);
  await utimes(join(dir, stale), old, old);
  const whole = () => new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array([7, 8])); controller.close(); } });
  expect(await uploadDocAsset(root, streamed("shot.png", "image/png", whole))).toMatchObject({ ok: true });
  expect((await files(root, "images")).sort()).toEqual([fresh, "shot.png"].sort());
});

test("an upload temp left in a bundle is neither listed nor served", async () => {
  const root = await page();
  const dir = join(root, "page/assets/images");
  await mkdir(dir, { recursive: true });
  const temp = "moved.png.tmp-0f2b6c1e-4d5a-4b7e-9c3d-1a2b3c4d5e6f";
  await writeFile(join(dir, temp), new Uint8Array([1, 2, 3]));
  await writeFile(join(dir, "kept.png"), new Uint8Array([9]));
  expect(await readDocAsset(root, `page/assets/images/${temp}`)).toMatchObject({ ok: false, status: 404 });
  const listed = await listManagedAssets(root, "page");
  expect(listed.assets.map((a: { path: string }) => a.path)).toEqual(["page/assets/images/kept.png"]);
});

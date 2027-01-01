// node scripts/docs-release-matrix.mjs <linked baseline checkout> [--rehearse]
// Run from the linked candidate root. Only clean builds produce release evidence.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { realpathSync } from "node:fs";
import { chromium } from "playwright";
import { expect } from "@playwright/test";

const [baseline, option] = process.argv.slice(2);
if (!baseline || (option && option !== "--rehearse")) throw Error("Expected a baseline checkout and optional --rehearse");
const roots = { old: realpathSync(baseline), new: process.cwd() };
const generations = Object.keys(roots);
const env = { ...process.env, NO_COLOR: "1" };
for (const key of ["DOCS_SHARED_API_URL", "DOCS_SHARED_PROJECT_ID", "DOCS_SHARED_API_TOKEN", "DOCS_STATIC", "FORCE_COLOR"]) delete env[key];

function revision(cwd) {
  const git = (...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  assert.equal(git("rev-parse", "--show-toplevel"), cwd);
  if (option) return null;
  assert.equal(git("status", "--porcelain"), "", "Release evidence needs a clean checkout");
  return git("rev-parse", "HEAD");
}

const baselineRevision = revision(roots.old);
const candidateRevision = revision(roots.new);
for (const cwd of Object.values(roots)) {
  execFileSync("bun", ["scripts/link-packages.ts", "--check"], { cwd, env, stdio: ["ignore", 2, 2] });
  execFileSync("bun", ["-e", 'import {ensureSpaBuilt} from "@codecaine-ai/docs-workbench"; await ensureSpaBuilt({mode:"serve",force:true})'],
    { cwd, env, stdio: ["ignore", 2, 2] });
}

const media = {
  legacy: { type: "html", props: { html: "<p>Figure</p>", title: "HTML diagram", caption: "Saved  caption" } },
  custom: { type: "html", props: { html: "<p>Second</p>", title: "Keep this title" } },
  clip: { type: "video", props: { src: "./assets/videos/demo.mp4", title: "Original clip" } },
};
const children = [];
async function serve(cwd, scratch) {
  const docs = join(scratch, "docs");
  const themes = join(scratch, "themes");
  await cp(join(cwd, "themes"), themes, { recursive: true });
  for (const editor of generations) {
    const doc = JSON.parse(await readFile("e2e/fixtures/corpus/50-autosave/doc.json", "utf8"));
    doc.id = editor;
    const target = editor + "-paste";
    await mkdir(join(docs, target), { recursive: true });
    await writeFile(join(docs, target, "doc.json"), JSON.stringify({ ...doc, id: target }));
    for (const [id, block] of Object.entries(media)) {
      doc.blocks[id] = { id, ...block, children: [] };
      doc.blocks.root.children.unshift(id);
    }
    await mkdir(join(docs, editor + "-cut"), { recursive: true });
    await writeFile(join(docs, editor + "-cut", "doc.json"), JSON.stringify({ ...doc, id: editor + "-cut" }));
    await mkdir(join(docs, editor), { recursive: true });
    await writeFile(join(docs, editor, "doc.json"), JSON.stringify(doc));
  }
  const child = spawn("bun", ["packages/docs-cli/src/index.ts", "serve", "--standalone",
    "--root", docs, "--themes-root", themes, "--port", "0"],
    { cwd, env: { ...env, CODECAINE_DOCS_STATE_DIR: join(scratch, "state") }, stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  return new Promise((resolve, reject) => {
    let log = "";
    const timer = setTimeout(() => reject(Error("Server start timed out: " + log)), 60000);
    const onData = data => {
      log += data;
      const ready = /\[docs-workbench\] (http:\/\/127\.0\.0\.1:\d+)\n/.exec(log);
      if (ready) { clearTimeout(timer); resolve(ready[1]); }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.once("error", reject);
    child.once("close", () => { clearTimeout(timer); reject(Error(log)); });
  });
}

async function focusEnd(page, paragraph) {
  // Click just after the last character. A synthetic selection can race
  // the editor's own selection update and split the original paragraph.
  await paragraph.scrollIntoViewIfNeeded();
  const point = await paragraph.evaluate(element => {
    const range = document.createRange();
    range.selectNodeContents(element);
    const last = Array.from(range.getClientRects()).at(-1);
    return { x: last.right + 1, y: last.top + last.height / 2 };
  });
  await page.mouse.click(point.x, point.y);
}

// A baseline editor can strip fields before sending the request. Compare
// the persisted destination with the source, even after a successful POST.
async function pasteMedia(page, editor, serverUrl) {
  const target = editor + "-paste";
  const paragraph = page.locator(".ProseMirror").getByText("The lamp burns until dawn.");
  await paragraph.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+c");
  await page.goto(serverUrl + "/#/" + target);
  await expect(page.locator('.ProseMirror [data-doc-node="docHtml"]')).toHaveCount(0);
  await focusEnd(page, paragraph);
  const pending = " Keep pending text.";
  const saved = page.waitForResponse(r => r.url().endsWith("/api/ops") &&
    r.request().method() === "POST" && r.request().postDataJSON().path === target, { timeout: 8000 });
  await page.keyboard.insertText(pending);
  await page.keyboard.press("ControlOrMeta+v");
  const response = await saved;
  const batch = response.request().postDataJSON().ops;
  assert.ok(batch.some(op => op.text?.some(span => span.insert.includes(pending))));
  assert.ok(batch.some(op => op.blockType === "video"));
  const body = await response.json();
  const persisted = await page.request.get(serverUrl + "/api/bundle?path=" + target);
  assert.equal(persisted.status(), 200);
  const { doc } = await persisted.json();
  assert.equal(doc.id, target);
  if (response.status() === 400 && body.issues?.some(issue =>
      ["$.op.props.title", "$.op.props.caption"].includes(issue.path))) {
    assert.deepEqual(doc.blocks.root.children, ["b-1"]);
    assert.equal(doc.blocks["b-1"].text[0].insert, "The lamp burns until dawn.");
    await expect(page.locator(".ProseMirror")).toContainText(pending.trim());
    await expect(page.locator('.ProseMirror [data-doc-node="docHtml"]')).toHaveCount(2);
    return "rejected";
  }
  assert.equal(response.status(), 200, JSON.stringify(body));
  const blocks = Object.values(doc.blocks);
  const savedText = blocks.flatMap(block => block.text ?? []).map(span => span.insert).join("");
  assert.ok(savedText.includes("The lamp burns until dawn." + pending), "Lost text typed with the paste");
  for (const block of Object.values(media)) {
    const copy = blocks.find(b => b.type === block.type &&
      (block.type === "video" ? b.props.src === block.props.src : b.props.html === block.props.html));
    assert.ok(copy, "Missing pasted " + block.type);
    if (copy.props.title !== block.props.title || copy.props.caption !== block.props.caption) {
      return "lost-text";
    }
    assert.deepEqual(copy.props, block.props);
  }
  return "preserved";
}

async function exercise(page, editor, clientUrl, serverUrl) {
  // Only static files change origin. Keep the entire API, including events,
  // locks and undo, on the selected server.
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== serverUrl) return route.abort();
    if (url.pathname === "/" || url.pathname.startsWith("/assets/")) {
      return route.continue({ url: clientUrl + url.pathname + url.search });
    }
    return route.continue();
  });
  async function check(text) {
    const response = await page.request.get(serverUrl + "/api/bundle?path=" + editor);
    assert.equal(response.status(), 200);
    const { doc } = await response.json();
    assert.equal(doc.blocks["b-1"].text.map(span => span.insert).join(""), text);
    for (const [id, block] of Object.entries(media)) assert.deepEqual(doc.blocks[id].props, block.props);
  }
  const original = "The lamp burns until dawn.";
  const paragraph = page.getByRole("main").getByRole("paragraph").filter({ hasText: original });
  await page.goto(serverUrl + "/#/" + editor);
  await expect(paragraph).toBeVisible();
  await check(original);
  const paste = await pasteMedia(page, editor, serverUrl);
  await page.goto(serverUrl + "/#/" + editor);
  await expect(page.locator('.ProseMirror [data-doc-node="docHtml"]')).toHaveCount(2);
  await focusEnd(page, paragraph);
  const saved = page.waitForResponse(r => r.url().endsWith("/api/ops") &&
    r.request().method() === "POST" && r.request().postData()?.includes("Saved."), { timeout: 8000 });
  await page.keyboard.type(" Saved.");
  const response = await saved;
  assert.equal(response.status(), 200, await response.text());
  const undo = page.getByRole("button", { name: "Undo last save" });
  await expect(undo).toBeVisible();
  await check(original + " Saved.");
  const undone = page.waitForResponse(r => r.url().endsWith("/api/undo"));
  await undo.click();
  assert.equal((await undone).status(), 200);
  await expect(paragraph).toHaveText(original);
  await check(original);
  await page.reload();
  await expect(paragraph).toHaveText(original);
  await check(original);

  // An old slash command sends the same props as a paste. Only the editor
  // creating the block knows it is fresh. The server must preserve either.
  await focusEnd(page, paragraph);
  await page.keyboard.press("Enter");
  await page.keyboard.type("/html");
  const html = page.getByText("HTML", { exact: true }).last();
  await expect(html).toBeVisible();
  const created = page.waitForResponse(r => r.url().endsWith("/api/ops") &&
    r.request().method() === "POST" && r.request().postData()?.includes("Your HTML diagram"),
    { timeout: 8000 });
  await html.click();
  const insert = await created;
  assert.equal(insert.status(), 200, await insert.text());
  const { doc } = await insert.json();
  const fresh = Object.values(doc.blocks).find(b => b.props.html === "<p>Your HTML diagram</p>");
  assert.ok(fresh);
  const schema = await (await page.request.get(serverUrl + "/api/blocks")).json();
  const htmlType = schema.components.flatMap(c => c.types).find(t => t.type === "html");
  if (htmlType.state.required.includes("title")) assert.equal(fresh.props.title, "HTML diagram");
  else if (editor === "new") assert.ok(!Object.hasOwn(fresh.props, "title"));
  await check(original);
  // Cut only the scratch source. A stale tab must not remove labels
  // before a second tab can discover that its paste discarded them.
  const source = editor + "-cut";
  await page.goto(serverUrl + "/#/" + source);
  await expect(page.locator('.ProseMirror [data-doc-node="docHtml"]')).toHaveCount(2);
  const before = await page.request.get(serverUrl + "/api/bundle?path=" + source);
  await page.locator(".ProseMirror").getByText(original).click();
  await page.keyboard.press("ControlOrMeta+a");
  const cutting = page.waitForResponse(r => r.url().endsWith("/api/ops") &&
    r.request().method() === "POST" && r.request().postDataJSON().path === source, { timeout: 8000 });
  await page.keyboard.press("ControlOrMeta+x");
  const cut = await cutting;
  const after = await page.request.get(serverUrl + "/api/bundle?path=" + source);
  assert.equal(after.status(), 200);
  const stored = (await after.json()).doc;
  const olderTab = serverUrl !== clientUrl && editor === "old";
  const capable = cut.request().postDataJSON().preserves_media_text === true;
  if (editor === "new") assert.ok(capable);
  if (olderTab && !capable) {
    assert.equal(cut.status(), 422, await cut.text());
    assert.equal((await cut.json()).code, "media_preservation_required");
    assert.deepEqual(stored, (await before.json()).doc);
    return { paste, cut: "protected" };
  }
  assert.equal(cut.status(), 200, await cut.text());
  for (const id of Object.keys(media)) assert.ok(!stored.blocks[id]);
  return { paste, cut: olderTab ? "capable" : "saved" };
}

const scratch = await mkdtemp(join(tmpdir(), "docs-matrix-"));
const cells = [];
let browser;
try {
  const urls = {};
  for (const name of generations) urls[name] = await serve(roots[name], join(scratch, name));
  browser = await chromium.launch();
  for (const editor of generations) for (const server of generations) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 2000 }, serviceWorkers: "block" });
    try {
      const { paste, cut } = await exercise(page, editor, urls[editor], urls[server]);
      cells.push({ editor, server, passed: paste === "preserved", paste, cut });
    } catch (error) {
      console.error({ editor, server }, error);
      cells.push({ editor, server, passed: false, paste: "unverified", cut: "unverified" });
    } finally {
      await page.close();
    }
  }
  assert.equal(revision(roots.old), baselineRevision);
  assert.equal(revision(roots.new), candidateRevision);
  console.log(JSON.stringify({ baselineRevision, candidateRevision, cells }, null, 2));
  if (cells.some(cell => !cell.passed)) process.exitCode = 1;
} finally {
  await browser?.close();
  await Promise.all(children.map(async child => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const closed = once(child, "close");
    child.kill();
    await closed;
  }));
  await rm(scratch, { recursive: true, force: true });
}

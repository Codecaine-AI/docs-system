// Run through the isolation preflight. stdout is one comparable JSON artifact.
import { cp, mkdir, mkdtemp, readdir, realpath, rm, utimes } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import assert from "node:assert/strict";

// TODO(port:A-FN): copyFixture: convertible: no await or throw in try, no runner in reach, no returned Promise
async function copyFixture(source: string, target: string) {
  // Git does not version mtimes. Give the same checked-in files the same metadata on every checkout.
  await mkdir(target);
  for (const entry of await readdir(source, { withFileTypes: true })) {
    const from = join(source, entry.name);
    const to = join(target, entry.name);
    if (entry.isDirectory()) await copyFixture(from, to);
    else {
      assert(entry.isFile(), `Unexpected fixture entry: ${from}`);
      await cp(from, to);
    }
    await utimes(to, 1_700_000_000, 1_700_000_000);
  }
}

// These rows are stamped when the disposable backlinks index is built.
function maskBacklinkTimes(data: Record<string, unknown>) {
  assert(Array.isArray(data.backlinks));
  for (const row of data.backlinks) {
    assert.equal(typeof row.updatedAt, "string");
    assert.equal(new Date(row.updatedAt).toISOString(), row.updatedAt);
    row.updatedAt = "<index-time>";
  }
}

// TODO(port:A-FN): capture: it awaits or throws inside `try`, and a failed `yield*` never reaches `catch` or `finally`
async function capture(workspace: string) {
  const { createDocsServeApp } = await import("../../packages/docs-workbench/src/server");
  const { createInteractionService } = await import("../../packages/docs-mcp/src/service");
  const docsRoot = join(workspace, "docs");
  await copyFixture(resolve(import.meta.dir, "../../e2e/fixtures/corpus"), docsRoot);
  await copyFixture(resolve(import.meta.dir, "../../themes"), join(workspace, "themes"));
  const app = createDocsServeApp({ docsRoot });
  const project = "fixture";
  process.env.CODECAINE_DOCS_BUILD = "fixture"; // Managed hosts supply their build id instead of probing sibling checkouts.
  const service = createInteractionService({ managed: true, projectIds: new Map([[docsRoot, project]]), judgmentEngine: null });
  const http = new Map<string, unknown>();
  const mcp = new Map<string, unknown>();
  const httpRoutes = new Set<string>();
  const mcpTools = new Set<string>();
  const skipped = {
    "/api/events": "Unbounded server-sent event stream.",
    docs_changeset_read: "The corpus contains no staged changeset.",
  };
  // TODO(port:A-CALLBACK): get: convertible: no await or throw in try, no runner in reach, no returned Promise
  async function get(route: string, args: Record<string, string> = {}, concrete = route, expectedStatus = 200) {
    const url = concrete + (Object.keys(args).length ? "?" + new URLSearchParams(args) : "");
    const response = await app.handle(new Request("http://localhost" + url));
    const bytes = Buffer.from(await response.arrayBuffer());
    assert.equal(response.status, expectedStatus, `${url}: ${response.status} ${bytes.toString().slice(0, 240)}`);
    assert(!http.has(url), url);
    httpRoutes.add(route);
    const headers = Object.fromEntries(response.headers);
    let body = headers["content-type"]?.includes("application/json") ? bytes.toString("utf8") : { base64: bytes.toString("base64") };
    if (route === "/api/backlinks") {
      const data = JSON.parse(bytes.toString());
      assert.equal(JSON.stringify(data), body);
      maskBacklinkTimes(data);
      body = JSON.stringify(data);
    }
    http.set(url, { status: response.status, headers, body });
    return bytes;
  }
  // TODO(port:A-CALLBACK): call: convertible: no await or throw in try, no runner in reach, no returned Promise
  async function call(name: string, args: Record<string, unknown>) {
    const result = await service.call(workspace, name, args);
    const data = result.structuredContent;
    const expectedError = (name === "docs_check" && data?.structurally_valid === true)
      || (name === "docs_changeset_read" && data?.status === 404);
    assert(data && (!result.isError || expectedError), `${name}: ${JSON.stringify(data).slice(0, 500)}`);
    const key = name + " " + JSON.stringify(args);
    assert(!mcp.has(key), key);
    mcpTools.add(name);
    // The service advertises the same payload as JSON text and as structured data.
    const normalized = structuredClone(data);
    assert.equal(typeof normalized.call_id, "string");
    assert.match(String(normalized.call_id), /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
    normalized.call_id = "<call-id>";
    if (name === "docs_capabilities") {
      assert.deepEqual(normalized.scope, { workspace });
      normalized.scope = { workspace: "<workspace>" };
    }
    if (name === "docs_backlinks") maskBacklinkTimes(normalized);
    const [first, ...rest] = result.content;
    assert(first?.type === "text");
    assert.equal(first.text, JSON.stringify(data));
    mcp.set(key, { ...result, structuredContent: normalized, content: [{ ...first, text: JSON.stringify(normalized) }, ...rest] });
    return data;
  }
  try {
    const tools = service.listTools();
    let cursor: unknown;
    do {
      const page = await call("docs_capabilities", cursor ? { cursor } : {});
      cursor = page.next_cursor;
    } while (cursor);
    await call("docs_guidance", { topic: "all" });
    await call("docs_tree", { project });
    await call("docs_search", { project, query: "field" });
    await call("docs_assets", { project });
    const changes = await call("docs_changesets", { project });
    assert.deepEqual(changes.changesets, [], "Add a successful changeset read for new fixture records");
    await call("docs_changeset_read", { project, changeset_id: "missing-fixture-record" });
    for (const route of ["tree", "blocks", "serve-config", "canvases", "changesets", "code-themes/active"]) await get("/api/" + route);
    for (const [catalog, field, param] of [["themes", "themes", "themeId"], ["code-themes", "codeThemes", "codeThemeId"]]) {
      const entries = JSON.parse((await get("/api/" + catalog)).toString())[field];
      assert(entries.length > 0);
      for (const { id } of entries) await get(`/api/${catalog}/:${param}`, {}, `/api/${catalog}/${encodeURIComponent(id)}`);
    }
    const files = [...new Bun.Glob("**/doc.json").scanSync({ cwd: docsRoot })].sort();
    assert(files.length > 0);
    for (const file of files) {
      const path = dirname(file);
      const target = { project, path };
      for (const name of ["docs_read", "docs_check", "docs_annotations", "docs_proposals", "docs_backlinks"]) await call(name, target);
      for (const route of ["bundle", "markdown", "annotations", "proposals", "changesets"]) await get("/api/" + route, { path });
      await get("/api/backlinks", { target: path });
      const doc = await Bun.file(join(docsRoot, file)).json();
      for (const block of Object.values<{ type: string; id: string; props: { src?: string } }>(doc.blocks)) {
        if (block.type !== "sequence" && block.type !== "canvas") continue;
        const src = block.props.src;
        assert(src);
        await call("docs_component_read", { ...target, blockId: block.id });
        await get("/api/" + block.type, { src: join(path, src) });
        await get("/api/" + block.type + "-by-doc", { path: file, src });
      }
    }
    for (const path of [...new Bun.Glob("**/assets/**/*").scanSync({ cwd: docsRoot, onlyFiles: true })].sort()) {
      await call("docs_assets", { project, path, include_content: true });
      const sidecar = path.endsWith(".canvas.json") || path.endsWith(".sequence.json");
      await get("/api/asset", { path }, "/api/asset", sidecar ? 400 : 200);
    }
    const registered = app.routes.filter(r => r.method === "GET").map(r => r.path);
    assert.deepEqual([...new Set(registered)].sort(), [...httpRoutes, "/api/events"].sort(), "Classify every registered GET");
    const reads = tools.filter(tool => tool.name !== "docs_begin" && !("required" in tool.inputSchema && Array.isArray(tool.inputSchema.required) && tool.inputSchema.required.includes("task_id")));
    assert.deepEqual(reads.map(tool => tool.name).sort(), [...mcpTools].sort(), "Classify every local MCP read");
    return { skipped, http: Object.fromEntries(http), mcp: Object.fromEntries(mcp), tools };
  } finally { service.close(); }
}

const temp = process.env.TMPDIR;
assert(temp);
// TODO(port:A-FN): requireChild: convertible: no await or throw in try, no runner in reach, no returned Promise
async function requireChild(root: string, child: string | undefined) {
  assert(child);
  const rel = relative(await realpath(root), await realpath(child));
  assert(rel && rel !== ".." && !rel.startsWith("../"), `Expected ${child} below ${root}`);
}
await requireChild(temp, process.env.HOME);
await requireChild(temp, process.env.XDG_STATE_HOME);
assert(process.env.XDG_STATE_HOME);
await requireChild(process.env.XDG_STATE_HOME, process.env.CODECAINE_DOCS_STATE_DIR);
// Guidance embeds its source path in the text and snapshot hash. Use the same
// path spelling on each Linux worktree while reading that worktree's real code.
process.chdir(resolve(import.meta.dir, "../.."));
assert.equal(await realpath("/proc/self/cwd"), resolve(import.meta.dir, "../.."));
process.env.CODECAINE_DOCS_PACKAGE_ROOT = "/proc/self/cwd/packages/docs-mcp";
const { stateDirectory } = await import("../../packages/docs-mcp/src/lifecycle");
assert.equal(stateDirectory(), process.env.CODECAINE_DOCS_STATE_DIR);
const run = await mkdtemp(join(temp, "capture-"));
try {
  const workspace = join(run, "fixture");
  await mkdir(workspace);
  const snapshot = await capture(workspace);
  process.stdout.write(JSON.stringify(snapshot, null, 2) + "\n");
} finally { await rm(run, { recursive: true, force: true }); }

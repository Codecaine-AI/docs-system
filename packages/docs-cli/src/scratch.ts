import { lstat, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

import { readDocsProjectConfig } from "@codecaine-ai/docs-index/project-policy";

const usage = "docs-cli scratch <name> [--serve [--port <0-65535>]]";

function parse(args: string[]) {
  const [name, ...flags] = args;
  if (!name || !/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/.test(name)) {
    throw new Error(`Usage: ${usage}. Use letters, digits, _ or - and start with a letter or digit.`);
  }
  let serve = false;
  let port: number | undefined;
  while (flags.length) {
    const flag = flags.shift();
    if (flag === "--serve" && !serve) serve = true;
    else if (flag === "--port" && port === undefined) {
      const value = flags.shift();
      if (!value || !/^\d+$/.test(value) || Number(value) > 65535) throw new Error("Invalid --port");
      port = Number(value);
    } else throw new Error(`Usage: ${usage}`);
  }
  if (!serve && port !== undefined) throw new Error("--port requires --serve");
  return { name, serve, port: port ?? 0 };
}

// Create one component at a time. Recursive mkdir would follow an existing link.
async function directory(path: string) {
  try {
    await mkdir(path, { mode: 0o700 });
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    if (!(await lstat(path)).isDirectory()) throw new Error(`Expected a real directory: ${path}`);
    return false;
  }
}

async function checkTree(path: string): Promise<void> {
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const file = join(path, entry.name);
    if (entry.isDirectory()) await checkTree(file);
    else if (!entry.isFile() || (await lstat(file)).nlink !== 1) throw new Error(`Unsafe scratch entry: ${file}`);
  }
}

// Discovery requires a normalized page. Use the workbench's create-doc operation
// in process, without opening a socket or sending a request to a shared service.
async function seed(docsRoot: string, title: string) {
  const { createDocsServeApp } = await import("@codecaine-ai/docs-workbench");
  const app = createDocsServeApp({ docsRoot, themeLocked: true });
  async function post(route: string, body: object) {
    const response = await app.handle(new Request(`http://localhost/api/changesets${route}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }));
    if (!response.ok) throw new Error(`Cannot create scratch page: ${await response.text()}`);
    return response;
  }
  const staged = await post("", {
    summary: "Create scratch page", entries: [],
    tree_ops: [{ kind: "create-doc", doc_path: "00-overview", title, position: 0 }],
  });
  const { changeset } = await staged.json() as { changeset: { id: string } };
  await post(`/${changeset.id}/accept`, {});
}

export async function openScratch(args: string[]) {
  const { name, serve, port } = parse(args);
  const base = join(homedir(), "kb-scratch");
  const parent = join(base, name);
  const workspace = join(parent, "docs-scratch");
  const docsRoot = join(workspace, "docs");
  const config = join(workspace, "codecaine.docs.json");
  const manifest = JSON.stringify({ name, docsRoot: "docs", products: ["docs"], scratchVersion: 1 }) + "\n";
  await directory(base);
  await directory(parent);
  // Discovery can redirect a nested workspace to an enclosing whole-folder project.
  for (let folder = parent; ; folder = dirname(folder)) {
    const enclosing = await readDocsProjectConfig(join(folder, "codecaine.docs.json"));
    if (enclosing && (docsRoot === enclosing.docsRootPath || docsRoot.startsWith(enclosing.docsRootPath + sep))) {
      throw new Error(`Scratch project overlaps an existing Docs root: ${enclosing.docsRootPath}`);
    }
    if (folder === dirname(folder)) break;
  }
  const created = await directory(workspace);
  if (created) {
    await mkdir(docsRoot);
    await seed(docsRoot, name);
    await writeFile(config, manifest, { flag: "wx" });
  } else {
    await checkTree(workspace);
    const entries = await readdir(workspace);
    if (entries.some(entry => !["docs", "codecaine.docs.json", ".state", "themes"].includes(entry)) ||
        !entries.includes("codecaine.docs.json") || await readFile(config, "utf8") !== manifest ||
        !(await lstat(docsRoot)).isDirectory()) {
      throw new Error(`Refusing to reuse unrelated or incomplete project: ${workspace}`);
    }
  }
  const quote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const cli = resolve(import.meta.dir, "../../docs-mcp/src/cli.ts");
  const instructions = [
    `${created ? "Created" : "Reopened"} scratch Docs project: ${workspace}`,
    `Docs root: ${docsRoot}`,
    "Local Docs tools (run in a shell):",
    `scratch_docs() { env -i PATH="$PATH" HOME="$HOME" CODECAINE_ENV_FILE=/dev/null CODECAINE_DOCS_STATE_DIR=${quote(join(workspace, ".state"))} bun --no-env-file ${quote(cli)} "$@" --workspace ${quote(workspace)}; }`,
    "scratch_docs capabilities",
    "scratch_docs call docs_begin --args '{}'",
    `scratch_docs call docs_tree --args '{"project":"<id from capabilities>"}'`,
    `scratch_docs call docs_read --args '{"project":"<id from capabilities>","task_id":"<task_id from docs_begin>","path":"<path from docs_tree>"}'`,
    "Use scratch_docs call TOOL --args JSON for each task call. Finish with scratch_docs stop.",
  ].join("\n");
  return { docsRoot, serve, port, instructions };
}

export async function serveScratch(docsRoot: string, port: number) {
  // runServe also reads DOCS_SHARED_API_* in standalone mode. Never proxy scratch traffic.
  const { ensureSpaBuilt, startDocsServe } = await import("@codecaine-ai/docs-workbench");
  const staticDir = await ensureSpaBuilt({ mode: "serve", log: console.error });
  const hostname = "127.0.0.1";
  const app = startDocsServe({ docsRoot, hostname, port, staticDir, watchFs: true, themeLocked: true });
  return `http://${hostname}:${app.server?.port ?? port}`;
}

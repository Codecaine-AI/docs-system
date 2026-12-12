// bunx vite build scripts/arena/web
// bun scripts/arena/serve.ts BASE test|live PORT
// Live traffic reaches the private socket through an SSH local forward on PORT.
import { Database } from "bun:sqlite";
import { chmodSync, lstatSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { createConnection } from "node:net";
import { join, resolve } from "node:path";
import { Schema } from "effect";
import { HTML_FRAME_BRIDGE_HASH } from "../../packages/docs-viewer/src/components/rich-text/html-frame";
import { io, runScript } from "../lib/script-failure";
import { openBallot } from "./ballot";
import { loadCorpus } from "./corpus";
import { results } from "./results";

const args = Schema.Tuple([Schema.NonEmptyString, Schema.Literals(["test", "live"]), Schema.NumberFromString]);
const policy = [
  // TypeBox compiles the Workbench's static document schemas with Function.
  "default-src 'none'", `script-src 'self' 'unsafe-eval' 'sha256-${HTML_FRAME_BRIDGE_HASH}'`, "style-src 'self' 'unsafe-inline'",
  "connect-src 'self'", "font-src 'self' data:", "img-src 'self' data: blob:",
  "media-src 'self' data: blob:", "frame-src 'none'", "worker-src 'self' blob:",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'",
].join("; ");

function staticFiles() {
  const root = resolve(import.meta.dirname, "../../node_modules/.cache/arena-web");
  const files = new Map<string, Blob>();
  function add(path: string, url: string) {
    files.set(url, new Blob([readFileSync(path)], { type: Bun.file(path).type }));
  }
  add(join(root, "index.html"), "/");
  for (const asset of readdirSync(join(root, "assets"), { withFileTypes: true })) {
    if (asset.isFile() && !asset.name.endsWith(".map")) {
      add(join(root, "assets", asset.name), "/assets/" + asset.name);
    }
  }
  return files;
}

async function claimSocket(path: string) {
  // Serialize the probe and bind. The OS releases the lock even on SIGKILL.
  const lock = new Database(path + ".lock");
  try {
    lock.exec("BEGIN EXCLUSIVE");
    const existing = lstatSync(path, { throwIfNoEntry: false });
    if (!existing) return lock;
    if (!existing.isSocket()) throw new Error("Expected a viewer socket");
    const stale = await new Promise<boolean>((resolve, reject) => {
      const client = createConnection(path);
      client.once("connect", () => {
        client.destroy();
        resolve(false);
      });
      client.once("error", error => {
        if ("code" in error && error.code === "ECONNREFUSED") resolve(true);
        else reject(error);
      });
    });
    if (!stale) throw new Error("The viewer is already running");
    if (lstatSync(path).ino !== existing.ino) throw new Error("Viewer socket changed during startup");
    unlinkSync(path);
    return lock;
  } catch (error) {
    lock.close();
    throw error;
  }
}

async function serve() {
  const [root, mode, port] = Schema.decodeUnknownSync(args)(process.argv.slice(2));
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid port");
  const base = resolve(root);
  const files = staticFiles();
  const corpus = loadCorpus(base);
  const dir = join(base, "private", mode);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  const ballot = openBallot(join(dir, "votes.sqlite"), corpus.manifestHash, corpus.sources);
  const host = "127.0.0.1:" + port;
  const origin = "http://" + host;
  const missing = () => new Response(null, { status: 404 });

  async function handle(req: Request) {
    if (req.headers.get("host") !== host) return missing();
    const site = req.headers.get("sec-fetch-site");
    if (site && site !== "none" && site !== "same-origin") return missing();
    const path = new URL(req.url).pathname;
    if (req.method === "POST" && path === "/api/vote") {
      if (req.headers.get("origin") !== origin ||
          req.headers.get("content-type")?.split(";")[0] !== "application/json") return missing();
      try {
        return Response.json(ballot.vote(await req.json()));
      } catch {
        return new Response(null, { status: 409 });
      }
    }
    if (req.method !== "GET") return missing();
    if (path === "/api/state") return Response.json(ballot.state());
    if (path === "/api/results" || path === "/api/export") {
      if (!ballot.state().locked) return missing();
      const report = results(ballot, corpus);
      if (path === "/api/results") return Response.json(report);
      const projects: Record<string, number> = {};
      for (const { project } of corpus.sources) projects[project] = (projects[project] ?? 0) + 1;
      return Response.json({ manifestHash: corpus.manifestHash, projects, ...report }, {
        headers: { "Content-Disposition": 'attachment; filename="rewrite-results.json"' },
      });
    }
    const match = /^\/api\/page\/([\w-]+)\/(A|B|Original)$/.exec(path);
    if (match) {
      const [, id, side] = match;
      if (side !== "A" && side !== "B" && side !== "Original") return missing();
      try {
        const { source, writer } = ballot.resolve(id, side);
        return Response.json(corpus.page(source, writer));
      } catch {
        return missing();
      }
    }
    const file = files.get(path);
    return file ? new Response(file) : missing();
  }

  const unix = join(dir, "viewer.sock");
  const lock = mode === "live" ? await claimSocket(unix) : undefined;
  const listener = mode === "live" ? { unix } : { hostname: "127.0.0.1", port };
  const server = Bun.serve({
    ...listener,
    development: false,
    maxRequestBodySize: 4096,
    async fetch(req) {
      const response = await handle(req);
      response.headers.set("Cache-Control", "no-store");
      response.headers.set("Content-Security-Policy", policy);
      response.headers.set("Referrer-Policy", "no-referrer");
      response.headers.set("X-Content-Type-Options", "nosniff");
      return response;
    },
    error: () => new Response(null, { status: 500 }),
  });
  console.log(mode === "live" ? unix : origin);
  async function stop() {
    await server.stop(true);
    ballot.close();
    lock?.close();
  }
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
}

await runScript(io(serve));
